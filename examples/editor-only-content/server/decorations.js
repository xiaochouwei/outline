"use strict";

// Runs in the original Outline editor module. Decorations are local to this
// EditorView. Neither the icons nor their labels are written into the Yjs doc.

/**
 * Provide local decorations and selection handling.
 *
 * @param editor the current Outline editor.
 * @param Decoration the native decoration constructor.
 * @param DecorationSet the decoration set constructor.
 * @param TextSelection the text selection constructor.
 * @returns ProseMirror view properties for this editor.
 */
function projectMaskView(editor, Decoration, DecorationSet, TextSelection) {
  const start = "【仅编辑】",
    end = "【/仅编辑】",
    column = "【隐藏列】",
    shown = "【本格可见】";
  const token = /【(?:\/?仅编辑|隐藏列|本格可见)】/g;
  const labels = {
    column: "This column is hidden except for cells explicitly marked visible.",
    cell: "Readers see asterisks in this cell.",
    visible: "Readers with access can see this cell.",
    text: "Readers see asterisks in place of this text.",
    broken: "Check for unmatched or misplaced visibility markers.",
  };
  const active = () =>
    editor.props.projectMaskAllowed === true && !editor.props.template;
  const plain = (node) => {
    let value = "";
    node.forEach((child) => {
      value += child.isText ? child.text : "\uFFFC".repeat(child.nodeSize);
    });
    return value;
  };
  function icon(type) {
    const tag = document.createElement("span"),
      inline = type === "text",
      visible = type === "visible";
    tag.setAttribute("role", "img");
    tag.setAttribute("aria-label", labels[type]);
    tag.title = labels[type];
    tag.dataset.projectMaskIcon = type;
    tag.style.cssText =
      "display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;" +
      "cursor:help;user-select:none;line-height:1;color:" +
      (visible ? "#239467" : "#bd781e") +
      ";" +
      (inline
        ? "vertical-align:-2px;margin-inline:3px 1px;"
        : "position:absolute;inset-inline-end:7px;top:9px;z-index:1;");
    const ns = "http://www.w3.org/2000/svg",
      svg = document.createElementNS(ns, "svg");
    for (const [key, value] of Object.entries({
      width: 14,
      height: 14,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.9,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })) {
      svg.setAttribute(key, String(value));
    }
    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      visible
        ? "M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
        : "M7 10V7a5 5 0 1 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm6 4v3"
    );
    svg.appendChild(path);
    tag.appendChild(svg);
    return tag;
  }
  function build(doc) {
    const list = [],
      boundaries = [],
      pairs = [];
    function marker(from, text) {
      const to = from + text.length;
      boundaries.push({ from, to, text });
      list.push(
        Decoration.inline(from, to, {
          "data-project-mask-token": "",
          "aria-hidden": "true",
          style: "display:none!important;user-select:none",
          contenteditable: "false",
        })
      );

      // A caret after a hidden text span would otherwise be placed inside a
      // display:none node. A non-editable widget provides a stable boundary.
      list.push(
        Decoration.widget(
          to,
          () => {
            const span = document.createElement("span");
            span.setAttribute("aria-hidden", "true");
            span.style.cssText =
              "display:inline-block;vertical-align:baseline;width:0;height:0;overflow:hidden;pointer-events:none;user-select:none";
            return span;
          },
          {
            side: -1,
            marks: [],
            key: "project-mask-edge",
            ignoreSelection: true,
          }
        )
      );
    }
    function badge(pos, type) {
      list.push(
        Decoration.widget(pos, () => icon(type), {
          key: "project-mask-" + type,
          marks: [],
          side: -1,
          ignoreSelection: true,
          stopEvent: (e) => e.type === "mousedown" || e.type === "pointerdown",
        })
      );
    }
    function broken(from, length) {
      // Invalid controls remain editable so a typo can be corrected.
      list.push(
        Decoration.inline(from, from + length, {
          title: labels.broken,
          style:
            "text-decoration:underline wavy #c43d39;background-color:rgba(219,64,64,.12)",
        })
      );
    }
    function textBlock(node, pos, scope) {
      const value = plain(node),
        base = pos + 1;
      let prefix = null;
      for (const m of value.matchAll(token)) {
        const value = m[0],
          at = base + m.index;
        if (value === start && prefix === null) {
          prefix = at;
          continue;
        }
        if (value === end && prefix !== null) {
          marker(prefix, start);
          marker(at, end);
          pairs.push({
            from: prefix,
            to: at + end.length,
            inside: prefix + start.length,
            until: at,
          });
          if (scope?.kind !== "cell" && prefix + start.length < at) {
            list.push(
              Decoration.inline(prefix + start.length, at, {
                "data-project-mask-text": "",
                title: labels.text,
                style:
                  "background-color:rgba(224,148,42,.16);border-radius:3px;box-decoration-break:clone",
              })
            );
          }
          if (scope?.kind !== "cell") {
            badge(at + end.length, "text");
          }
          prefix = null;
          continue;
        }
        if (
          m.index === 0 &&
          pos === scope?.first &&
          ((scope.kind === "column" && value === column) ||
            (scope.kind === "visible" && value === shown))
        ) {
          marker(at, value);
        } else {
          broken(at, value.length);
        }
      }
      if (prefix !== null) {
        broken(prefix, start.length);
      }
    }
    function walk(node, pos, scope) {
      if (node.isTextblock) {
        return textBlock(node, pos, scope);
      }
      if (node.type.spec.tableRole === "table" && node.firstChild) {
        const hidden = [];
        node.firstChild.forEach((c) =>
          hidden.push(
            c.firstChild?.isTextblock && plain(c.firstChild).startsWith(column)
          )
        );
        node.forEach((row, rowAt, y) =>
          row.forEach((cell, cellAt, x) => {
            const cellPos = pos + 2 + rowAt + cellAt;
            let mode;
            const text =
              cell.childCount === 1 && cell.firstChild.type.name === "paragraph"
                ? plain(cell.firstChild)
                : "";
            const full =
              text.startsWith(start) &&
              text.endsWith(end) &&
              !/【(?:\/?仅编辑|隐藏列|本格可见)】/.test(
                text.slice(start.length, -end.length)
              );
            if (hidden[x] || full) {
              const kind = full
                ? "cell"
                : y === 0
                  ? "column"
                  : text.startsWith(shown)
                    ? "visible"
                    : "cell";
              mode = { kind, first: cellPos + 1 };
              list.push(
                Decoration.node(cellPos, cellPos + cell.nodeSize, {
                  "data-project-mask-cell": kind,
                  style: "padding-inline-end:27px",
                  title: labels[kind],
                })
              );

              // Outline positions td/th itself. Keep the icon out of the text
              // block so the icon never becomes part of the selected password.
              badge(cellPos + cell.nodeSize - 1, kind);
            }
            walk(cell, cellPos, mode);
          })
        );
        return;
      }
      node.forEach((child, offset) => walk(child, pos + 1 + offset, scope));
    }
    walk(doc, -1);
    return {
      doc,
      decorations: DecorationSet.create(doc, list),
      boundaries,
      pairs,
    };
  }
  let cache;
  function layout(doc) {
    if (cache?.doc !== doc) {
      cache = build(doc);
    }
    return cache;
  }
  function move(view, at, extend = false) {
    const state = view.state;
    view.dispatch(
      state.tr.setSelection(
        TextSelection.create(
          state.doc,
          extend ? state.selection.anchor : at,
          at
        )
      )
    );
  }

  // A browser selection that looks like one entire value may include the
  // invisible controls. Limit direct user edits to the corresponding inner
  // range. Do not rewrite arbitrary transactions, especially Yjs and undo.
  function target(view) {
    if (!active() || !view.editable || view.composing) {
      return;
    }
    const { selection, doc } = view.state;
    const { from, to } = selection;
    const { boundaries, pairs } = layout(doc);
    const edge = boundaries.find((b) =>
      selection.empty
        ? (b.text === column || b.text === shown) &&
          from >= b.from &&
          from < b.to
        : selection.ranges.some((r) => r.$from.pos < b.to && r.$to.pos > b.from)
    );
    if (!edge) {
      return;
    }
    const blocked = {
      blocked: true,
      safe: edge.text === end ? edge.from : edge.to,
    };
    if (selection.ranges.length !== 1) {
      return blocked;
    }
    const $base = doc.resolve(edge.from);

    // A one-cell selection spans the paragraph node, including both tokens.
    if (from < $base.start() - 1 || to > $base.end() + 1) {
      return blocked;
    }
    const left = Math.max($base.start(), from),
      right = Math.min($base.end(), to);
    if (edge.text === column || edge.text === shown) {
      if (boundaries.some((b) => b !== edge && left < b.to && right > b.from)) {
        return blocked;
      }
      return { from: Math.max(edge.to, left), to: Math.max(edge.to, right) };
    }
    const pair = pairs.find(
      (p) =>
        p.from <= left &&
        right <= p.to &&
        edge.from >= p.from &&
        edge.to <= p.to
    );
    if (!pair) {
      return blocked;
    }
    const inside = (pos) => Math.max(pair.inside, Math.min(pos, pair.until));
    return { from: inside(left), to: inside(right) };
  }
  function warn() {
    editor.props.onNotice?.(
      "This selection crosses a hidden range. Edit one range or cell at a time.",
      "warning"
    );
    return true;
  }
  function replace(view, range, value, paste = false) {
    if (
      range.blocked ||
      typeof value !== "string" ||
      /[\r\n]|【(?:\/?仅编辑|隐藏列|本格可见)】/.test(value)
    ) {
      return warn();
    }
    const { from, to } = range;
    const tr = view.state.tr;
    tr.setSelection(TextSelection.create(tr.doc, from, to));
    if (value) {
      tr.insertText(value);
    } else {
      tr.deleteSelection();
    }
    if (paste) {
      tr.setMeta("paste", true).setMeta("uiEvent", "paste");
    }
    view.dispatch(tr);
    return true;
  }
  function navigate(view, key, extend = false) {
    if (!active() || !view.editable || view.composing) {
      return false;
    }
    const { doc, selection } = view.state;
    const backward = key === "ArrowLeft" || key === "Backspace";
    const deleting = key === "Backspace" || key === "Delete";
    if (
      !(selection instanceof TextSelection) ||
      (!selection.empty && (deleting || !extend))
    ) {
      return false;
    }
    const { head } = selection;
    const { boundaries, pairs } = layout(doc);
    const edge = boundaries.find((b) =>
      backward ? b.from < head && head <= b.to : b.from <= head && head < b.to
    );
    if (!edge) {
      return false;
    }
    if (deleting) {
      const empty = pairs.find(
        (p) => p.inside === p.until && p.from <= head && head <= p.to
      );
      if (empty) {
        view.dispatch(view.state.tr.delete(empty.from, empty.to));
        return true;
      }
    }
    move(view, backward ? edge.from : edge.to, extend);
    return true;
  }
  return {
    decorations: (state) => (active() ? layout(state.doc).decorations : null),
    handleTextInput(view, from, to, text) {
      const range = target(view);
      return range ? replace(view, range, text) : false;
    },
    handlePaste(view, event, slice) {
      const range = target(view);
      if (!range) {
        return false;
      }

      // A replacement in a single protected field is text-only. Do not
      // silently remove other rows or split a pair across paragraphs.
      const value =
        event.clipboardData?.getData("text/plain") ||
        slice?.content.textBetween(0, slice.content.size, "\n");
      if (!value || event.clipboardData?.files?.length) {
        return warn();
      }
      return replace(view, range, value, true);
    },
    handleKeyDown(view, event) {
      if (
        !event.isComposing &&
        !view.state.selection.empty &&
        ["Backspace", "Delete", "Enter"].includes(event.key)
      ) {
        const range = target(view);
        if (range) {
          return event.key === "Enter" ? warn() : replace(view, range, "");
        }
      }
      if (
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.isComposing ||
        !["ArrowLeft", "ArrowRight", "Backspace", "Delete"].includes(event.key)
      ) {
        return false;
      }
      return navigate(view, event.key, event.shiftKey);
    },
    handleDOMEvents: {
      blur: editor.handleEditorBlur,
      focus: editor.handleEditorFocus,
      compositionstart(view, event) {
        const range = target(view);
        if (!range) {
          return false;
        }

        // Set the IME's initial replacement selection before composition.
        // Leave the composition itself to the native editor.
        if (range.blocked) {
          if (event.cancelable) {
            event.preventDefault();
          } else {
            move(view, range.safe);
          }
          warn();
        } else {
          const { state } = view;
          view.dispatch(
            state.tr.setSelection(
              TextSelection.create(state.doc, range.from, range.to)
            )
          );
        }
        return false;
      },
      cut(view, event) {
        if (view.state.selection.empty || !target(view)) {
          return false;
        }
        event.preventDefault();
        editor.props.onNotice?.(
          "Cut just the text inside a hidden range.",
          "warning"
        );
        return true;
      },
      beforeinput(view, event) {
        if (
          !active() ||
          !view.editable ||
          view.composing ||
          event.isComposing ||
          !event.cancelable
        ) {
          return false;
        }
        const type = event.inputType;
        const range = target(view);
        if (
          range &&
          (type === "insertParagraph" || type === "insertLineBreak")
        ) {
          event.preventDefault();
          return warn();
        }
        if (
          range &&
          (type === "insertText" ||
            type === "insertReplacementText" ||
            (type?.startsWith("delete") && !view.state.selection.empty))
        ) {
          event.preventDefault();
          return replace(
            view,
            range,
            type.startsWith("delete") ? "" : event.data
          );
        }
        if (
          /^delete(?:Content|Word|SoftLine|HardLine)(?:Backward|Forward)$/.test(
            type
          )
        ) {
          if (
            !navigate(view, type.endsWith("Backward") ? "Backspace" : "Delete")
          ) {
            return false;
          }
          event.preventDefault();
          return true;
        }
        const { doc, selection } = view.state;
        if (
          type !== "insertText" ||
          !event.data ||
          !selection.empty ||
          !(selection instanceof TextSelection)
        ) {
          return false;
        }
        const pos = selection.head;
        const empty = layout(doc).pairs.some(
          (p) => p.inside === pos && pos === p.until
        );
        if (!empty) {
          return false;
        }

        // Insert the first character at the exact ProseMirror position between
        // adjacent opening/closing controls, even when the browser normalizes
        // an empty DOM range to an adjacent visual caret.
        event.preventDefault();
        view.dispatch(view.state.tr.insertText(event.data, pos));
        return true;
      },
    },
    clipboardTextSerializer(slice, view) {
      if (!active()) {
        return;
      }

      // Delegate to the existing Markdown serializer, then remove controls
      // only from plain text. Rich copies preserve the protection metadata.
      const serializer = view.state.plugins.find(
        (p) => p.props.clipboardTextSerializer
      )?.props.clipboardTextSerializer;
      const text =
        serializer?.(slice, view) ??
        slice.content.textBetween(0, slice.content.size, "\n\n");
      return text.replace(token, "") || "\u200B";
    },
  };
}

/**
 * Attach the decoration factory to the editor bundle.
 *
 * @returns the filename, expected digest, and replacements.
 */
function decorationChanges() {
  // editor.NJcCttKa.js already imports these constructors from the same
  // vendor chunk as the editor. Inject the view props before its own events.
  const before =
    "new Pe(this.elementRef.current,{handleDOMEvents:{blur:this.handleEditorBlur,focus:this.handleEditorFocus}";
  const anchor = "var I=e(i()),mt=500;";
  return [
    "editor.NJcCttKa.js",
    "ee7fdb6426fe19674258cba491a8702555701c567c614b01f421dad7743715c7",
    [
      [anchor, anchor + "\n" + projectMaskView.toString() + "\n"],
      [
        before,
        "new Pe(this.elementRef.current,{...projectMaskView(this,Ge,Be,Re)",
      ],
      [
        "componentDidUpdate(e){if(this.props.value",
        "componentDidUpdate(e){if(e.projectMaskAllowed!==this.props.projectMaskAllowed&&this.view&&!this.view.isDestroyed)this.view.setProps({});if(this.props.value",
      ],
    ],
  ];
}

module.exports = { decorationChanges, projectMaskView };
