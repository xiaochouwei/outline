"use strict";

// This factory also runs in Outline's editor module. Use its own ProseMirror
// constructors so selections, undo, and collaborative transactions stay native.

/**
 * Build commands using the active editor’s own classes.
 *
 * @param TextSelection the text selection constructor.
 * @param closeHistory the native undo boundary helper.
 * @param icon a visibility icon factory.
 * @param inlineGroup the inline formatting group.
 * @returns the menu and selection helpers.
 */
function createMaskEditor(TextSelection, closeHistory, icon, inlineGroup) {
  const open = "【仅编辑】",
    close = "【/仅编辑】",
    column = "【隐藏列】",
    exception = "【本格可见】";
  const allowed = (editor) =>
    editor.props.projectMaskAllowed === true &&
    !editor.props.readOnly &&
    !editor.props.template &&
    editor.view?.editable &&
    !editor.view.isDestroyed;

  // Keep string offsets equal to ProseMirror offsets, including inline atoms.
  function blockText(block) {
    let text = "";
    block.forEach((node) => {
      text += node.isText ? node.text : "\uFFFC".repeat(node.nodeSize);
    });
    return text;
  }

  // Split the selection at existing markers. A mixed selection only protects
  // additional text. Removing protection is always an explicit, separate action.
  function scan(text, from, to) {
    const add = [],
      remove = [];
    let cursor = 0,
      start = null;
    function visible(end) {
      const a = Math.max(from, cursor),
        b = Math.min(to, end);
      if (a < b && /[^\uFFFC]/.test(text.slice(a, b))) {
        add.push([a, 0, open], [b, 0, close]);
      }
    }
    for (const { 0: token, index } of text.matchAll(
      /【仅编辑】|【\/仅编辑】|【隐藏列】|【本格可见】/g
    )) {
      if (start === null) {
        visible(index);
      }
      if (token === open) {
        if (start !== null) {
          return null;
        }
        start = index;
      } else if (token === close) {
        if (start === null) {
          return null;
        }
        const left = start + open.length;
        const a = Math.max(from, left),
          b = Math.min(to, index);

        // A partial reveal splits the old pair around just the selected text.
        // Selecting only a delimiter must not expose the whole secret.
        if (
          a < b ||
          (left === index && from < index + close.length && to > start)
        ) {
          remove.push(
            a <= left ? [start, open.length] : [a, 0, close],
            b >= index ? [index, close.length] : [b, 0, open]
          );
        }
        start = null;
      } else if (start !== null) {
        return null;
      }
      cursor = index + token.length;
    }
    if (start !== null) {
      return null;
    }
    visible(text.length);
    return { add, remove };
  }

  function textPlan({ selection, doc }) {
    const add = [],
      remove = [];
    let broken = false,
      completeCell = false;

    // CellSelection has one range per cell, not one contiguous text range.
    for (const { $from, $to } of selection.ranges) {
      doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
        if (!node.isTextblock) {
          return;
        }
        const base = pos + 1;
        const text = blockText(node),
          from = $from.pos - base,
          to = $to.pos - base;
        const plan = scan(text, from, to);
        if (
          selection.ranges.length === 1 &&
          parent?.type.spec.tableRole === "cell" &&
          parent.childCount === 1 &&
          $from.pos >= pos &&
          $to.pos <= pos + node.nodeSize
        ) {
          // Decorations make both the literal selection and a selection
          // extending into an invisible delimiter look identical.
          completeCell =
            from <= (text.startsWith(open) ? open.length : 0) &&
            to >= text.length - (text.endsWith(close) ? close.length : 0);
        }
        if (!plan) {
          broken = true;
        } else {
          for (const [at, size, text] of plan.add) {
            add.push([base + at, size, text]);
          }
          for (const [at, size, text] of plan.remove) {
            remove.push([base + at, size, text]);
          }
        }
        return false;
      });
    }
    if (broken) {
      return {
        label: "Check the hidden range",
        error:
          "The hidden range is incomplete. Undo the last edit and select the text again.",
      };
    }
    if (add.length) {
      return {
        edits: add,
        tooltip: completeCell ? "Hide only this cell" : undefined,
      };
    }
    if (remove.length) {
      return {
        edits: remove,
        reveal: true,
        tooltip: completeCell
          ? "This cell is hidden. Show just this cell to readers."
          : undefined,
      };
    }
  }

  // Inspect the header as well as the selected text. A cell in a hidden
  // column is private even if it contains no inline delimiters at all.
  function protectedCell($pos) {
    let depth = $pos.depth;
    while (
      depth &&
      !["cell", "header_cell"].includes($pos.node(depth).type.spec.tableRole)
    ) {
      depth--;
    }
    if (depth < 3 || !$pos.index(depth - 2)) {
      return;
    }
    const table = $pos.node(depth - 2),
      x = $pos.index(depth - 1);
    const heading = table.firstChild.maybeChild(x)?.firstChild;
    if (!heading?.isTextblock || !blockText(heading).startsWith(column)) {
      return;
    }
    const cell = $pos.node(depth),
      base = $pos.start(depth) + 1;
    const before = $pos.index(depth - 3) - 1;
    const prev = before >= 0 ? $pos.node(depth - 3).child(before) : null;
    const legacy =
      depth === 3 &&
      prev?.isTextblock &&
      prev.textContent.trim().startsWith("【开发】");
    return { cell, base, legacy };
  }

  function cellPlan({ selection, doc }) {
    const blocked = (error) => ({ label: "This cell is hidden", error });
    let target,
      mixed = false;
    for (const { $from, $to } of selection.ranges) {
      doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
        if (!node.isTextblock) {
          return;
        }
        const next = protectedCell(doc.resolve(pos + 1));
        if (!next || (target && target.base !== next.base)) {
          mixed = true;
        }
        if (next) {
          target = next;
        }
        return false;
      });
    }
    if (!target) {
      return;
    }
    const { cell, base, legacy } = target;
    if (legacy) {
      return blocked("This table uses an unsupported legacy format.");
    }
    if (
      mixed ||
      selection.ranges.length !== 1 ||
      cell.childCount !== 1 ||
      cell.firstChild.type.name !== "paragraph"
    ) {
      return blocked(
        "Select one cell with a single paragraph. Other rows stay hidden."
      );
    }
    const text = blockText(cell.firstChild);
    if (text.startsWith(exception)) {
      return {
        edits: [[base, exception.length]],
        tooltip: "This cell is visible. Hide just this cell.",
        notice: "This cell is now hidden.",
      };
    }

    // Reveal a cell only when its complete value was selected. The old UI
    // could leave an additional inline pair around the whole value. Replace
    // that pair in the same transaction without changing the value or marks.
    const wrapped =
      text.startsWith(open) &&
      text.endsWith(close) &&
      !/【(?:\/?仅编辑|隐藏列|本格可见)】/.test(
        text.slice(open.length, -close.length)
      );
    const start = wrapped ? open.length : 0,
      end = wrapped ? text.length - close.length : text.length;
    if (
      selection.from > base + start ||
      selection.to < base + end ||
      end <= start
    ) {
      return blocked("Select the entire value to reveal this cell.");
    }
    if (!wrapped && /【(?:\/?仅编辑|隐藏列|本格可见)】/.test(text)) {
      return blocked(
        "This cell contains hidden text. Adjust the column setting first."
      );
    }
    return {
      reveal: true,
      edits: wrapped
        ? [
            [base, open.length, exception],
            [base + end, close.length],
          ]
        : [[base, 0, exception]],
      tooltip: "This cell is hidden. Show just this cell to readers.",
      notice: "This cell is visible. Other rows are unchanged.",
    };
  }

  function columnPlan(selection) {
    const { $from, $to } = selection;
    let depth = $from.depth;
    while (
      depth &&
      !["cell", "header_cell"].includes($from.node(depth).type.spec.tableRole)
    ) {
      depth--;
    }
    if (depth < 3) {
      return;
    }
    const whole = !!selection.isColSelection?.();
    if (
      !whole &&
      (selection.ranges.length !== 1 ||
        $from.index(depth - 2) !== 0 ||
        $to.pos > $from.end(depth))
    ) {
      return;
    }
    const table = $from.node(depth - 2);
    const first = table.firstChild;
    const columns = whole
      ? [selection.$anchorCell.index(), selection.$headCell.index()]
      : [$from.index(depth - 1)];
    const unsupported = {
      whole,
      error:
        "Column visibility requires a rectangular table without merged cells.",
    };
    for (let i = 0; i < table.childCount; i++) {
      const row = table.child(i);
      if (row.childCount !== first.childCount) {
        return unsupported;
      }
      for (let j = 0; j < row.childCount; j++) {
        const { colspan, rowspan } = row.child(j).attrs;
        if (colspan > 1 || rowspan > 1) {
          return unsupported;
        }
      }
    }
    const add = [],
      remove = [],
      clear = [];
    let pos = $from.start(depth - 2) + 1; // first cell, before its opening token
    for (let j = 0; j <= Math.max(...columns); j++) {
      const cell = first.child(j);
      if (j >= Math.min(...columns)) {
        if (!cell.firstChild?.isTextblock) {
          return unsupported;
        }
        const text = blockText(cell.firstChild);
        if (
          text.startsWith(column) &&
          cell.textContent.lastIndexOf(column) === 0
        ) {
          remove.push([pos + 2, column.length]);
        } else if (cell.textContent.includes(column)) {
          return {
            whole,
            error:
              "The header has an incomplete visibility setting. Undo the last edit and try again.",
          };
        } else {
          add.push([pos + 2, 0, column]);
        }
      }
      pos += cell.nodeSize;
    }

    // Remove one-cell overrides with their column rule. A later hide must
    // protect all rows again, including cells previously made visible.
    if (!add.length) {
      table.forEach((row, rowOffset, y) => {
        if (!y) {
          return;
        }
        row.forEach((cell, cellOffset, x) => {
          if (x < Math.min(...columns) || x > Math.max(...columns)) {
            return;
          }
          if (
            cell.firstChild?.isTextblock &&
            blockText(cell.firstChild).startsWith(exception)
          ) {
            clear.push([
              $from.start(depth - 2) + rowOffset + 1 + cellOffset + 2,
              exception.length,
            ]);
          }
        });
      });
    }
    return {
      whole,
      edits: add.length ? add : [...remove, ...clear],
      reveal: !add.length,
    };
  }

  function commit(editor, edits, cursor) {
    const { view } = editor;

    // Outline 1.13.0's sa() receives an EditorView and manages both histories.
    closeHistory(view);
    const { tr, schema, selection } = view.state;

    // Insert only the delimiters. Replacing selected content would destroy
    // links, formatting, cell structure and collaborative anchors.
    for (const [at, size, value] of edits.sort((a, b) => b[0] - a[0])) {
      if (size && value) {
        tr.replaceWith(at, at + size, schema.text(value));
      } else if (size) {
        tr.delete(at, at + size);
      } else {
        tr.insert(at, schema.text(value));
      }
    }
    if (cursor !== undefined) {
      tr.setSelection(TextSelection.create(tr.doc, cursor));
    } else if (selection instanceof TextSelection) {
      const from = tr.mapping.map(selection.from, 1),
        to = tr.mapping.map(selection.to, -1);
      tr.setSelection(TextSelection.create(tr.doc, from, Math.max(from, to)));
    }
    view.dispatch(tr.scrollIntoView());
    closeHistory(view);
    view.focus();
  }

  function toolbar(items, editor) {
    if (!allowed(editor)) {
      return items;
    }
    const { selection, doc } = editor.view.state;
    if (selection.empty || selection.node) {
      return items;
    }
    const cols = columnPlan(selection);
    const extra = [];
    function button(plan, isColumn) {
      if (!plan) {
        return;
      }
      const label =
        plan.label ||
        (isColumn
          ? plan.reveal
            ? "Show column to readers"
            : "Hide column from readers"
          : plan.reveal
            ? "Show to readers"
            : "Hide from readers");
      extra.push({
        name: isColumn ? "projectMaskColumn" : "projectMaskText",
        label,
        group: inlineGroup,
        icon: icon(plan.reveal),
        tooltip:
          plan.error ||
          plan.tooltip ||
          (isColumn
            ? plan.reveal
              ? "Show this column. Separately hidden text stays hidden."
              : "Hide this column, including new rows"
            : plan.reveal
              ? "Show only the selected text to readers"
              : "Hide the selection from readers. Editors can still see it."),
        onClick() {
          if (!allowed(editor)) {
            return;
          }
          const current = editor.view.state;
          if (current.doc !== doc || !current.selection.eq(selection)) {
            editor.props.onNotice?.(
              "The selection changed. Select the text again.",
              "warning"
            );
            return;
          }
          if (plan.error) {
            return editor.props.onNotice?.(plan.error, "warning");
          }
          commit(editor, plan.edits);
          const note =
            plan.notice ||
            (isColumn
              ? plan.reveal
                ? "This column is visible. Individually hidden text stays hidden."
                : "This column is hidden, including new rows."
              : plan.reveal
                ? "Readers can now see this selection after you save."
                : "The selection is hidden.");
          editor.props.onNotice?.(note, "success");
        },
      });
    }

    // Keep existing protected header text reversible without suggesting that
    // hiding just the heading would protect the values below it.
    button(cols, true);
    if (!cols?.whole) {
      const plan = cellPlan(editor.view.state) || textPlan(editor.view.state);
      if (!cols || plan?.reveal || plan?.error) {
        button(plan, false);
      }
    }
    return extra.length ? [...extra, ...items] : items;
  }

  function slash(items, editor) {
    if (!allowed(editor)) {
      return items;
    }

    // Outline removes the slash and its search query before invoking noop.
    const insert = {
      name: "noop",
      title: "Hide from readers",
      keywords: "hide private redact editor only",
      icon: icon(false),
      onClick() {
        if (!allowed(editor)) {
          return;
        }
        const { selection } = editor.view.state;
        const { $from } = selection;
        if (!selection.empty || !$from.parent.isTextblock) {
          return;
        }
        if (protectedCell($from)) {
          return editor.props.onNotice?.(
            "Select the entire value to change visibility for this cell.",
            "warning"
          );
        }
        const offset = $from.parentOffset,
          text = blockText($from.parent);
        const trial = text.slice(0, offset) + open + close + text.slice(offset);
        const hitsToken = Array.from(
          text.matchAll(/【仅编辑】|【\/仅编辑】|【隐藏列】|【本格可见】/g)
        ).some((m) => offset > m.index && offset < m.index + m[0].length);
        if (
          hitsToken ||
          (text.startsWith(column) && offset < column.length) ||
          !scan(trial, offset, offset + open.length + close.length)
        ) {
          return editor.props.onNotice?.(
            "Place the cursor outside an existing hidden range.",
            "warning"
          );
        }
        commit(
          editor,
          [[selection.from, 0, open + close]],
          selection.from + open.length
        );
      },
    };
    return [insert, ...items];
  }
  return { toolbar, slash, allowed, scan };
}

/**
 * Describe the editor menu changes for this release.
 *
 * @returns the filename, expected digest, and replacements.
 */
function editorChanges() {
  // Outline 1.13.0 extension bundle. tt = TextSelection, sa = closeHistory,
  // J = useEditor. Insert after command filtering, before either menu renders.
  // Defer imported bindings until the first render, including for cyclic imports.
  const init = `var maskUI;function projectMask(){return maskUI??=(${createMaskEditor.toString()})(tt,sa,show=>Z.jsx(show?X.EyeIcon:X.HiddenIcon,{}),W.inline)}`;
  return [
    "extensions.CoOOXlxl.js",
    "488779e20dfb87f24aecd5b43c294f8ad00eee13253c3bdffb562f34afcf1707",
    [
      ["function hr(e){", init + "function hr(e){"],
      [
        "{elementRef:n}=J(),r=mr(e.isActive)",
        "maskEditor=J(),{elementRef:n}=maskEditor,r=mr(e.isActive)",
      ],
      [
        "items:i})}var gr=m(hr)",
        "items:projectMask().slash(i,maskEditor)})}var gr=m(hr)",
      ],
      ["k=Qn(k),k=k.map(", "k=Qn(k),k=projectMask().toolbar(k,r),k=k.map("],
      [
        "y&&(_===null||_===`link`)&&!t",
        "y&&(g.empty||!projectMask().allowed(r))&&(_===null||_===`link`)&&!t",
      ],
    ],
  ];
}

module.exports = { editorChanges, createMaskEditor };
