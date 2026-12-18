"use strict";

// PostgreSQL jsonb, ProseMirror and Yjs order object keys differently. This
// comparison covers text, hidden ranges, their location, and all structure
// used to decide what readers may see. Styling remains server-authoritative.
function projectSaveInput(content) {
  function node(n) {
    return [
      n.type,
      n.text ?? null,
      n.attrs?.colspan ?? 1,
      n.attrs?.rowspan ?? 1,
      n.attrs?.checked === true,
      (n.content || []).map(node),
    ];
  }
  return JSON.stringify(node(content));
}

/**
 * Hash the same document structure as the browser.
 *
 * @param content the editor snapshot as JSON.
 * @returns the hex-encoded snapshot fingerprint.
 */
function fingerprint(content) {
  return require("node:crypto")
    .createHash("sha256")
    .update(projectSaveInput(content))
    .digest("hex");
}

// In the browser this runs after the native save returns. The Yjs text often
// reaches PostgreSQL later than the title and document properties. Retry only
// the exact version requested by the editor, never the latest arbitrary body.
// The Document module imports ne (Outline's CSRF-aware API client) and le
// (toasts). This function runs at module scope, outside the hook's local ne.
async function projectSave(item, snapshot, editor) {
  if (!item.preferences?.projectMaskAllowed || item.isDraft) {
    return;
  }
  const json = snapshot?.toJSON();
  if (
    item.preferences.projectMaskTracked === false &&
    json &&
    !JSON.stringify(json).includes("【")
  ) {
    return;
  }
  const same = () =>
    snapshot &&
    snapshot === editor?.view?.state?.doc &&
    !editor.view.isDestroyed &&
    !editor.props?.cacheOnly &&
    !editor.props?.readOnly &&
    editor.view.editable !== false;
  if (!same()) {
    throw Error("The content changed. Save again.");
  }
  const bytes = new TextEncoder().encode(projectSaveInput(json));

  // Web Crypto is unavailable on some HTTP intranet origins. Outline's own
  // collaboration module already bundles lib0's standard SHA-256 function.
  const digest = globalThis.crypto?.subtle
    ? new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))
    : (await import("./vendor-collab.CdhSv1bF.js")).projectMaskDigest(bytes);
  const fingerprint = Array.from(digest, (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
  for (const delay of [0, 550, 1100, 1600, 2200, 3000, 3500]) {
    if (delay) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    if (!same()) {
      throw Error("The content changed. Save again.");
    }
    const { data } = await ne
      .post("/projectView.save", { id: item.id, fingerprint }, { retry: false })
      .catch(() => {
        throw Error(
          "The document was saved. Check your connection and permissions, then save again to confirm the reader view."
        );
      });
    if (data?.status === "pending") {
      continue;
    }
    if (data?.status === "plain") {
      return;
    }
    if (data?.status === "invalid") {
      throw Error(
        "The reader view is unavailable. Check the hidden ranges and table structure."
      );
    }
    if (data?.status !== "saved") {
      throw Error("Could not confirm the reader view. Save again.");
    }
    if (!same()) {
      throw Error("The content changed. Save again.");
    }
    le.success("Saved. Readers with access can see the redacted document.");
    return;
  }
  throw Error("This edit is still syncing. Save again when syncing finishes.");
}

/**
 * Build the client confirmation helpers.
 *
 * @returns the JavaScript source for the document module.
 */
function saveCode() {
  return (
    "\n" + projectSaveInput.toString() + "\n" + projectSave.toString() + "\n"
  );
}

/**
 * Connect explicit saves to the existing document callbacks.
 *
 * @returns the document module replacements.
 */
function saveChanges() {
  // Native useDocumentSave: explicit Mod-S supplies done:false; Mod-Enter and
  // Done supply done:true. Title autosave also sets done:false, so explicitly
  // exclude autosaves. Icon changes have neither done nor publish.
  const save =
    "let t=await e.save(void 0,{publish:n.publish,autosave:n.autosave});";
  const share =
    "!n&&!g&&D.update&&(0,Z.jsx)(J,{children:(0,Z.jsx)(tr,{document:e})})";
  const publish = "action:It,disabled:o,hideOnActionDisabled:!0";
  return [
    [
      "function un({document:e,editorRef:t,readOnly:n}){",
      "function un({document:e,editorRef:t,readOnly:n}){const projectBusy=Q.useRef(false);",
    ],
    [
      "if(e.isSaving)return;let r=t.current?.view.state.doc;",
      "const projectEditor=t.current,projectExplicit=!!e.preferences?.projectMaskAllowed&&!n.autosave&&" +
        '(typeof n.done==="boolean"||n.publish===true)&&(!e.isDraft||n.publish===true);' +
        "if(projectBusy.current)return;" +
        "if(projectExplicit&&(e.isSaving||!projectEditor?.view?.editable||projectEditor.props?.cacheOnly||projectEditor.props?.readOnly))" +
        '{le.error("The editor is syncing. Try saving again shortly.");return}' +
        "if(e.isSaving)return;let r=t.current?.view.state.doc;",
    ],
    [
      save,
      "projectBusy.current=projectExplicit;" +
        save +
        'if(projectExplicit){if(!e.preferences?.projectMaskAllowed||e.isDraft)throw Error("Check the document status, refresh, and try saving again.");' +
        "await projectSave(e,r,projectEditor);}",
    ],
    [
      "finally{d(!1),p(!1)}}},[e,t,o,s,i]",
      "finally{projectBusy.current=false;d(!1),p(!1)}}},[e,t,o,s,i]",
    ],
    [
      "savingIsDisabled:e.isSaving||O,onSelectTemplate:ee,onSave:j",
      "savingIsDisabled:e.isSaving||O||C,onSelectTemplate:ee,onSave:j,projectEditable:!i&&!!o.update&&!!e.preferences?.projectMaskAllowed",
    ],
    ["onSave:c}){let{t:u}=L()", "onSave:c,projectEditable}){let{t:u}=L()"],

    // The continuous editor has no Done button. Reuse its own Button, header
    // layout and callback without replacing the native Share or Draft actions.
    [
      share,
      share +
        ',projectEditable&&!n&&!g&&!r&&(0,Z.jsx)(J,{children:(0,Z.jsx)(H,{content:"Save to let readers see the unhidden content",shortcut:`${se}+S`,children:(0,Z.jsx)(U,{onClick:()=>c({done:!1}),disabled:a,neutral:!0,hideIcon:!0,children:"Save"})})})',
    ],
    [
      publish,
      "...(projectEditable&&r&&e.collectionId?{onClick:()=>c({done:!0,publish:!0})}:{action:It}),disabled:o,hideOnActionDisabled:!0",
    ],
  ];
}
module.exports = { fingerprint, saveCode, saveChanges };
