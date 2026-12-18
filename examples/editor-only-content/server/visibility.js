"use strict";

// Only a version matched to an explicit editor save can show ordinary text.
const { createHash } = require("node:crypto");
const mask = "******";
const open = "【仅编辑】",
  close = "【/仅编辑】",
  column = "【隐藏列】",
  exception = "【本格可见】";
const plain = (text) => ({ type: "text", text });
const paragraph = (text) => ({
  type: "paragraph",
  content: text ? [plain(text)] : [],
});
const supportedMarks = new Set([
  "strong",
  "em",
  "underline",
  "strikethrough",
  "code_inline",
]);
const groups = new Set([
  "blockquote",
  "ordered_list",
  "bullet_list",
  "list_item",
  "checkbox_list",
  "checkbox_item",
]);
const textBlocks = new Set([
  "paragraph",
  "heading",
  "code_block",
  "code_fence",
]);
const inlineString = (node) =>
  (node.content || [])
    .map((child) => (child.type === "text" ? child.text : "\uFFFC"))
    .join("");

/**
 * Bind a confirmation to a page, collection, and stored body.
 *
 * @param doc the document under review.
 * @returns the confirmation digest.
 */
function digestFor(doc) {
  // A change to scope, layout, formatting or the stored body invalidates the review.
  const version = "editor-only-prototype-v1";
  return createHash("sha256")
    .update(JSON.stringify([version, doc.id, doc.collectionId, doc.content]))
    .digest("hex");
}
function inline(node, skip = 0) {
  // Recognize delimiters even if formatting, Yjs, or pasted text split one
  // delimiter across several text nodes. Only emit safe characters and marks.
  const source = inlineString(node);
  const ranges = [];
  let start = skip,
    hidden = false;
  for (const match of source.matchAll(
    /【仅编辑】|【\/仅编辑】|【隐藏列】|【本格可见】/g
  )) {
    if (match.index < skip) {
      continue;
    }
    if (match[0] === exception) {
      throw Error(
        "A cell exception must start a data cell in a hidden column."
      );
    }
    if (match[0] === column || match[0] !== (hidden ? close : open)) {
      throw Error("Check for an unmatched or misplaced visibility marker.");
    }
    if (!hidden) {
      ranges.push([start, match.index]);
      ranges.push([match.index, match.index + open.length, true]);
    }
    hidden = !hidden;
    start = match.index + match[0].length;
  }
  if (hidden) {
    throw Error("A hidden range has no closing marker.");
  }
  ranges.push([start, source.length]);
  const result = [];
  let at = 0,
    i = 0;
  for (const child of node.content || []) {
    const end = at + (child.type === "text" ? child.text.length : 1);
    while (i < ranges.length && ranges[i][0] < end) {
      const [a, b, redact] = ranges[i];
      if (redact) {
        if (a >= at) {
          result.push(plain(mask));
        }
      } else if (a < b && b > at) {
        if (child.type === "br") {
          result.push({ type: "br" });
        } else if (child.type === "text") {
          const output = plain(child.text.slice(Math.max(0, a - at), b - at));
          const marks = (child.marks || [])
            .filter((m) => supportedMarks.has(m.type))
            .map((m) => ({ type: m.type }));
          if (marks.length) {
            output.marks = marks;
          }
          if (output.text) {
            result.push(output);
          }
        } else {
          result.push(plain("[Omitted]"));
        }
      }
      if (b > end) {
        break;
      }
      i++;
    }
    at = end;
  }
  return result;
}
function sanitize(node, skip = 0, stats) {
  const type = node.type;
  if (
    ["paragraph", "heading"].includes(type) &&
    inlineString(node).trim().startsWith("【开发】")
  ) {
    throw Error("Legacy table controls are unsupported in this prototype.");
  }
  if (textBlocks.has(type)) {
    const attrs =
      type === "heading"
        ? { level: Math.min(6, Math.max(1, Number(node.attrs?.level) || 2)) }
        : undefined;
    return { type, ...(attrs ? { attrs } : {}), content: inline(node, skip) };
  }
  if (type === "hr") {
    return { type };
  }
  if (type === "table") {
    const rows = node.content || [],
      width = rows[0]?.content?.length;
    if (
      !width ||
      rows.some(
        (r) =>
          r.type !== "tr" ||
          r.content?.length !== width ||
          r.content.some(
            (c) =>
              !["td", "th"].includes(c.type) ||
              (c.attrs?.colspan ?? 1) !== 1 ||
              (c.attrs?.rowspan ?? 1) !== 1
          )
      )
    ) {
      throw Error("Split merged cells before hiding a column.");
    }
    const hidden = rows[0].content.map((c) =>
      inlineString(c.content?.[0] || {}).startsWith(column)
    );
    return {
      type,
      content: rows.map((r, y) => ({
        type: "tr",
        content: r.content.map((c, x) => {
          const parts = c.content || [];
          if (hidden[x] && y > 0) {
            if (!hasMarkers(c, /【本格可见】/)) {
              return { type: c.type, content: [paragraph(mask)] };
            }
            if (
              !stats ||
              parts.length !== 1 ||
              parts[0].type !== "paragraph" ||
              !inlineString(parts[0]).startsWith(exception)
            ) {
              throw Error(
                "A visible exception must contain one paragraph in a hidden column."
              );
            }
            stats.shown++;
            return {
              type: c.type,
              content: [sanitize(parts[0], exception.length, stats)],
            };
          }
          return {
            type: c.type,
            content: parts.map((part, i) =>
              sanitize(part, hidden[x] && !y && !i ? column.length : 0, stats)
            ),
          };
        }),
      })),
    };
  }
  if (groups.has(type)) {
    const attrs =
      type === "checkbox_item"
        ? { checked: node.attrs?.checked === true }
        : undefined;
    return {
      type,
      ...(attrs ? { attrs } : {}),
      content: (node.content || []).map((part) => sanitize(part, 0, stats)),
    };
  }
  return paragraph("[Attachment or unsupported content omitted]");
}
function toText(n) {
  if (n.type === "text") {
    return n.text.replace(/[\\<>[\]`|]/g, "\\$&");
  }
  if (n.type === "br") {
    return "\n";
  }
  const separator =
    n.type === "tr" ? " | " : textBlocks.has(n.type) ? "" : "\n";
  return (n.content || []).map(toText).join(separator);
}

/**
 * Validate the controls and prepare a separate document for readers.
 *
 * @param doc the document under review.
 * @returns the digest, status, and filtered content.
 */
function review(doc) {
  const digest = digestFor(doc);
  const result = [];
  const stats = { shown: 0 };
  let warning = "";
  try {
    if (doc.content?.type !== "doc" || !Array.isArray(doc.content.content)) {
      throw Error("Open the document and save again.");
    }
    for (const block of doc.content.content) {
      result.push(sanitize(block, 0, stats));
    }
    if (stats.shown) {
      warning = `Visible cell exceptions: ${stats.shown}`;
    }
    if (!result.length) {
      result.push(paragraph(""));
    }
    return {
      digest,
      valid: true,
      warning,
      content: { type: "doc", content: result },
    };
  } catch (error) {
    return {
      digest,
      valid: false,
      warning: error.message,
      content: {
        type: "doc",
        content: [paragraph("The reader view is unavailable.")],
      },
    };
  }
}

/**
 * Validate the proposed reader version before saving.
 *
 * @param doc the document under review.
 * @param previous the preceding confirmation if present.
 * @returns the confirmation status and optional digest.
 */
function saveProjection(doc, previous) {
  // Keep withdrawn versions unavailable until explicitly reviewed.
  if (previous && !previous.digest) {
    return { status: "withdrawn" };
  }
  const result = review(doc);
  if (!result.valid) {
    return { status: "invalid" };
  }
  return { status: "saved", digest: result.digest };
}

/**
 * Generate matching JSON and text for a confirmed version.
 *
 * @param doc the document under review.
 * @param approval the stored document confirmation.
 * @returns the reader payload or null if an editor must save again.
 */
function visibleBody(doc, approval) {
  if (!approval?.digest || approval.digest !== digestFor(doc)) {
    return null;
  }
  const result = review(doc);
  if (!result.valid) {
    return null;
  }
  return { data: result.content, text: toText(result.content) };
}
function hasMarkers(n, pattern) {
  if (!n || !Array.isArray(n.content)) {
    return false;
  }
  if (
    n.content.some((child) => child.type === "text") &&
    pattern.test(inlineString(n))
  ) {
    return true;
  }
  return n.content.some((child) => hasMarkers(child, pattern));
}
module.exports = { review, digestFor, visibleBody, saveProjection };
