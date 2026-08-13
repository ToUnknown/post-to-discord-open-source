import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { detectedImageType, fileDataUrl, hasPostContent, imageSelectionError, MAX_IMAGE_COUNT } from "./discord.js";
import { generationCompatibilityReason, inspectGifAnimation, markdownAfterGeneration } from "./generation.js";
import { useLinkPreviews } from "./link-previews.js";

const VIEW_OPTIONS = [
  { id: "raw", label: "Raw Markdown" },
  { id: "rendered", label: "Rendered Markdown" },
];

async function api(path, body) {
  const response = await fetch(path, body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok === false) throw new Error(result.error || "The request did not complete.");
  return result;
}

function RemoveIcon() {
  return <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" /></svg>;
}

function TrashIcon() {
  return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M9 3h6a1 1 0 0 1 1 1v3M6.5 7l.75 12.25A2 2 0 0 0 9.25 21h5.5a2 2 0 0 0 2-1.75L17.5 7M10 11v6m4-6v6" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" /></svg>;
}

function PlusIcon() {
  return <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="M9 3.5v11M3.5 9h11" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" /></svg>;
}

function AttachmentsIcon() {
  return <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="m4 14 3.4-3.5 2.4 2.4 1.9-1.9 4.3 4.4M6.5 6.8h.01M4.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 15V5a1.5 1.5 0 0 1 1.5-1.5Z" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.45" /></svg>;
}

function CheckMark() {
  return <svg className="destination__check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.25 8.25 3 3 6.5-6.5" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>;
}

function ChevronDown() {
  return <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true"><path d="m1 1 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

function FocusDialog({ label, children, onClose, className = "dialog" }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.requestAnimationFrame(() => closeRef.current?.focus());
    const keyDown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const controls = [...(dialogRef.current?.querySelectorAll("button:not([disabled]), input:not([disabled]), [href]") ?? [])];
      if (!controls.length) return;
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", keyDown); };
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={className} ref={dialogRef} role="dialog" aria-modal="true" aria-label={label}>
        <button className="modal-close" type="button" aria-label={`Close ${label}`} ref={closeRef} onClick={onClose}><RemoveIcon /></button>
        {children}
      </section>
    </div>,
    document.body,
  );
}

function ViewSwitch({ activeView, disabled = false, onChange }) {
  const switchRef = useRef(null);
  const buttonRefs = useRef({});
  useLayoutEffect(() => {
    const element = switchRef.current;
    const active = buttonRefs.current[activeView];
    if (!element || !active) return undefined;
    const position = () => {
      const parent = element.getBoundingClientRect();
      const button = active.getBoundingClientRect();
      element.style.setProperty("--view-switch-pill-x", `${button.left - parent.left}px`);
      element.style.setProperty("--view-switch-pill-width", `${button.width}px`);
      element.dataset.ready = "true";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    Object.values(buttonRefs.current).forEach((button) => observer.observe(button));
    return () => observer.disconnect();
  }, [activeView]);
  return <div className="view-switch" role="group" aria-label="Markdown view" data-view={activeView} ref={switchRef}>
    <span className="view-switch__indicator" aria-hidden="true"><span className="view-switch__active-labels">{VIEW_OPTIONS.map((option) => <span className="view-switch__visual-label" key={option.id}>{option.label}</span>)}</span></span>
    {VIEW_OPTIONS.map((option) => <button className="view-switch__button" type="button" key={option.id} aria-pressed={activeView === option.id} disabled={disabled} onClick={() => onChange(option.id)} ref={(element) => { if (element) buttonRefs.current[option.id] = element; }}><span className="view-switch__button-label">{option.label}</span></button>)}
  </div>;
}

function DestinationSelector({ destinations, disabled, selected, status, onSelect }) {
  const [isOpen, setIsOpen] = useState(false);
  const selectorRef = useRef(null);
  const triggerRef = useRef(null);
  const optionRefs = useRef({});
  const displayed = selected || (status === "error" ? "Unavailable" : status === "ready" ? "No destination" : "Loading…");
  useEffect(() => {
    const outside = (event) => { if (!selectorRef.current?.contains(event.target)) setIsOpen(false); };
    const escape = (event) => { if (event.key === "Escape" && isOpen) { setIsOpen(false); triggerRef.current?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [isOpen]);
  const select = (name) => { onSelect(name); setIsOpen(false); triggerRef.current?.focus(); };
  const keys = (event) => {
    const index = destinations.indexOf(document.activeElement?.dataset.destination);
    if ((event.key === "Enter" || event.key === " ") && index >= 0) { event.preventDefault(); select(destinations[index]); return; }
    let next = index;
    if (event.key === "ArrowDown") next = (index + 1) % destinations.length;
    else if (event.key === "ArrowUp") next = (index - 1 + destinations.length) % destinations.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = destinations.length - 1;
    else return;
    event.preventDefault(); optionRefs.current[destinations[next]]?.focus();
  };
  return <div className="destination" ref={selectorRef}>
    <button className="destination__trigger" type="button" aria-haspopup="menu" aria-expanded={isOpen} disabled={disabled} ref={triggerRef} onClick={() => destinations.length && setIsOpen((open) => !open)} onKeyDown={(event) => { if (event.key === "ArrowDown" && destinations.length) { event.preventDefault(); setIsOpen(true); window.requestAnimationFrame(() => optionRefs.current[selected || destinations[0]]?.focus()); } }}><span className="destination__value" key={displayed}>{displayed}</span><ChevronDown /></button>
    {isOpen && destinations.length ? <div className="destination__menu" role="menu" aria-label="Destinations" onKeyDown={keys}><div className="destination__group" role="group" aria-label="Local destinations"><span className="destination__group-label">Local destinations</span><div className="destination__list">{destinations.map((name) => <button className="destination__option" type="button" role="menuitemradio" aria-checked={selected === name} data-destination={name} key={name} ref={(element) => { if (element) optionRefs.current[name] = element; }} onClick={() => select(name)}><span>{name}</span>{selected === name ? <CheckMark /> : null}</button>)}</div></div></div> : null}
  </div>;
}

function AttachmentErrorPopup({ message, onDismiss }) {
  if (!message) return null;
  return createPortal(<div className="attachment-error-popup" role="alert"><p>{message}</p><button className="attachment-error-popup__dismiss" type="button" aria-label="Dismiss image error" onClick={onDismiss}><RemoveIcon /></button></div>, document.body);
}

function AttachmentThumbnail({ attachment, className = "" }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span className={`attachment__fallback ${className}`} aria-label={`${attachment.name} preview unavailable`}>Image unavailable</span> : <img className={className} src={attachment.previewUrl} alt={attachment.name} draggable="false" onError={() => setFailed(true)} />;
}

function galleryRowSizes(count) {
  if (count <= 3) return count ? [count] : [];
  const twoRows = count % 3 === 1 ? 2 : count % 3 === 2 ? 1 : 0;
  return [...Array.from({ length: twoRows }, () => 2), ...Array.from({ length: (count - twoRows * 2) / 3 }, () => 3)];
}

function RenderedAttachments({ attachments, disabled, onOpen }) {
  const spans = galleryRowSizes(attachments.length).flatMap((row) => Array.from({ length: row }, () => 6 / row));
  if (!attachments.length) return null;
  return <section className="rendered-attachments" data-count={attachments.length} aria-label="Attached images">{attachments.map((attachment, index) => <button className="rendered-attachment" type="button" key={attachment.id} style={{ gridColumn: `span ${spans[index]}` }} disabled={disabled} aria-label={`Open ${attachment.name}`} onClick={(event) => onOpen(attachment.id, event.currentTarget)}><AttachmentThumbnail attachment={attachment} className="rendered-attachment__image" /></button>)}</section>;
}

function AttachmentViewer({ attachment, onClose, onRemove, onPrevious, onNext, canNavigate }) {
  const closeRef = useRef(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  return createPortal(<div className="attachment-viewer" role="dialog" aria-modal="true" aria-label={`Image preview: ${attachment.name}`} onPointerDown={(event) => event.target === event.currentTarget && onClose()} onKeyDown={(event) => { if (event.key === "Escape") onClose(); if (canNavigate && event.key === "ArrowLeft") onPrevious(); if (canNavigate && event.key === "ArrowRight") onNext(); }} tabIndex="-1"><div className="attachment-viewer__actions">{canNavigate ? <><button className="attachment-viewer__button" type="button" aria-label="Previous image" onClick={onPrevious}>←</button><button className="attachment-viewer__button" type="button" aria-label="Next image" onClick={onNext}>→</button></> : null}<button className="attachment-viewer__button" type="button" ref={closeRef} aria-label="Close image preview" onClick={onClose}><RemoveIcon /></button><button className="attachment-viewer__button attachment-viewer__button--danger" type="button" aria-label={`Delete ${attachment.name}`} onClick={() => onRemove(attachment.id)}><TrashIcon /></button></div><AttachmentThumbnail attachment={attachment} className="attachment-viewer__image" /></div>, document.body);
}

function AttachmentOrganizer({ attachments, onOpen, onRemove, onReorder, onClose }) {
  const dialogRef = useRef(null);
  const doneRef = useRef(null);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const [draggingId, setDraggingId] = useState(null);
  const [targetId, setTargetId] = useState(null);
  useEffect(() => { window.requestAnimationFrame(() => doneRef.current?.focus()); }, []);
  const dragStart = (event, id) => { if (event.pointerType === "mouse" && event.button !== 0) return; dragRef.current = { id, pointerId: event.pointerId, moved: false, element: event.currentTarget }; event.currentTarget.setPointerCapture?.(event.pointerId); };
  const dragMove = (event) => { const drag = dragRef.current; if (!drag || drag.pointerId !== event.pointerId) return; drag.moved = true; setDraggingId(drag.id); const tile = document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-attachment-id]"); const next = tile?.dataset.attachmentId; if (next && next !== drag.id && next !== targetId) { setTargetId(next); onReorder(drag.id, next); } };
  const dragEnd = (event) => { const drag = dragRef.current; if (!drag || drag.pointerId !== event.pointerId) return; suppressClickRef.current = drag.moved; if (drag.element?.hasPointerCapture?.(event.pointerId)) drag.element.releasePointerCapture(event.pointerId); dragRef.current = null; setDraggingId(null); setTargetId(null); };
  return createPortal(<div className="attachment-organizer" role="dialog" aria-modal="true" aria-labelledby="attachment-organizer-title" ref={dialogRef} onKeyDown={(event) => event.key === "Escape" && onClose()} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd}><header className="attachment-organizer__header"><div className="attachment-organizer__heading"><h2 id="attachment-organizer-title">Images</h2><span className="attachment-organizer__count">{attachments.length} / {MAX_IMAGE_COUNT}</span></div><p className="attachment-organizer__instruction">Up to 10 images, 10 MiB each. Drag to set the posting order.</p><button className="attachment-organizer__done" type="button" ref={doneRef} onClick={onClose}>Done</button></header><div className="attachment-organizer__content"><div className="attachment-organizer__grid" aria-label="Attached images">{attachments.map((attachment, index) => <figure className={`attachment-organizer__tile${draggingId === attachment.id ? " attachment-organizer__tile--dragging" : ""}${targetId === attachment.id ? " attachment-organizer__tile--target" : ""}`} data-attachment-id={attachment.id} key={attachment.id}><button className="attachment-organizer__open" type="button" aria-label={`Open ${attachment.name}, position ${index + 1} of ${attachments.length}`} onPointerDown={(event) => dragStart(event, attachment.id)} onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return; } onOpen(attachment.id); }} onKeyDown={(event) => { const next = event.key === "ArrowLeft" || event.key === "ArrowUp" ? index - 1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? index + 1 : index; if (next !== index) { event.preventDefault(); if (attachments[next]) onReorder(attachment.id, attachments[next].id); } }}><AttachmentThumbnail attachment={attachment} className="attachment-organizer__image" /><span className="attachment-organizer__order" aria-hidden="true">{index + 1}</span></button><button className="attachment__remove attachment-organizer__remove" type="button" aria-label={`Remove ${attachment.name}`} onClick={() => onRemove(attachment.id)}><RemoveIcon /></button></figure>)}</div></div></div>, document.body);
}

function AttachmentDrawer({ attachments, disabled, onOpen, onRemove, onReorder }) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef(null);
  if (!attachments.length) return null;
  const close = () => { setIsOpen(false); window.requestAnimationFrame(() => triggerRef.current?.focus()); };
  return <div className="attachment-drawer">{isOpen ? <AttachmentOrganizer attachments={attachments} onRemove={onRemove} onReorder={onReorder} onOpen={(id) => { setIsOpen(false); onOpen(id, triggerRef.current); }} onClose={close} /> : null}<button className="attachment-drawer__trigger" type="button" ref={triggerRef} disabled={disabled} aria-label={`${isOpen ? "Hide" : "Show"} ${attachments.length} attachments`} aria-expanded={isOpen} onClick={() => setIsOpen((value) => !value)}><AttachmentsIcon /><span className="attachment-drawer__count">{attachments.length}</span></button></div>;
}

function CompactAttachments({ attachments }) {
  return attachments.length ? <div className="confirmation-images" aria-label={`${attachments.length} attached images`}>{attachments.map((item) => <AttachmentThumbnail attachment={item} key={item.id} />)}</div> : null;
}

function ConfirmationDialog({ destination, attachments, onCancel, onConfirm, isSending }) {
  return <FocusDialog label="Confirm send" onClose={onCancel} className="confirmation"><h2>Send as {destination}?</h2><p>Local destination</p><CompactAttachments attachments={attachments} /><div className="confirmation__actions"><button type="button" className="control-button" onClick={onCancel} disabled={isSending}>Cancel</button><button type="button" className="control-button control-button--primary" onClick={onConfirm} disabled={isSending}>{isSending ? "Sending…" : "Confirm send"}</button></div></FocusDialog>;
}

function LinkPreviewCard({ preview }) {
  const [failed, setFailed] = useState(false);
  if (preview.status === "loading") return <div className="link-preview link-preview--loading" aria-label={`Loading preview for ${preview.url}`}><span className="link-preview__skeleton link-preview__skeleton--site" /><span className="link-preview__skeleton link-preview__skeleton--title" /><span className="link-preview__skeleton link-preview__skeleton--description" /></div>;
  return <a className={`link-preview link-preview--${preview.status}`} href={preview.url} target="_blank" rel="noreferrer" aria-label={`${preview.title}, ${preview.siteName}`}><span className="link-preview__site">{preview.siteName}</span><strong className="link-preview__title">{preview.title}</strong>{preview.description ? <span className="link-preview__description">{preview.description}</span> : null}{preview.imageUrl && !failed ? <img className="link-preview__image" src={preview.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : null}</a>;
}

function LinkPreviews({ previews }) {
  return previews.length ? <section className="link-previews" aria-label="Link previews">{previews.map((preview) => <LinkPreviewCard preview={preview} key={preview.url} />)}</section> : null;
}

function Settings({ status, update, close }) {
  const [name, setName] = useState(""); const [url, setUrl] = useState(""); const [key, setKey] = useState(""); const [x, setX] = useState(""); const [error, setError] = useState("");
  const save = async (action, values = {}) => { try { await update(await api("/api/settings", { action, ...values })); setName(""); setUrl(""); setKey(""); setX(""); setError(""); } catch (reason) { setError(reason.message); } };
  const rename = (current) => { const next = window.prompt("New destination name", current); if (next) void save("renameWebhook", { oldName: current, name: next }); };
  const replace = (current) => { const next = window.prompt("Replacement destination URL"); if (next) void save("replaceWebhook", { name: current, webhookUrl: next }); };
  const state = (configured) => <span className={`settings-status${configured ? " settings-status--configured" : ""}`}>{configured ? "Configured" : "Not configured"}</span>;
  return <FocusDialog label="Settings" onClose={close} className="settings-dialog">
    <header className="settings-header"><h2>Settings</h2><p>Manage local destinations and generation access.</p></header>
    {error ? <p className="settings-error" role="alert">{error}</p> : null}
    <div className="settings-sections">
      <section className="settings-section">
        <div className="settings-section__heading"><div><h3>Discord destinations</h3><p>Webhooks stay on this computer and are never shown again.</p></div><span className="settings-count">{status.destinations.length}</span></div>
        {status.destinations.length ? <ul className="settings-destinations">{status.destinations.map((item) => <li key={item}><strong>{item}</strong><div><button type="button" onClick={() => rename(item)}>Rename</button><button type="button" onClick={() => replace(item)}>Replace URL</button><button type="button" className="settings-action--danger" onClick={() => void save("removeWebhook", { name: item })}>Remove</button></div></li>)}</ul> : <p className="settings-empty">No destinations added.</p>}
        <div className="settings-add settings-add--destination"><input aria-label="New destination name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Destination name" /><input aria-label="New destination URL" value={url} type="password" onChange={(event) => setUrl(event.target.value)} placeholder="Discord webhook URL" /><button type="button" className="control-button control-button--primary" disabled={!name || !url} onClick={() => void save("addWebhook", { name, webhookUrl: url })}>Add</button></div>
      </section>
      <section className="settings-section">
        <div className="settings-section__heading"><div><h3>OpenAI API key</h3><p>Required to generate Discord reactions.</p></div>{state(status.openaiConfigured)}</div>
        <div className="settings-credential"><input aria-label="OpenAI API key" type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={status.openaiConfigured ? "Enter a replacement key" : "Enter API key"} /><button type="button" className="settings-action--primary" disabled={!key} onClick={() => void save("replaceOpenAIKey", { value: key })}>Save key</button>{status.openaiConfigured ? <button type="button" className="settings-action--danger" onClick={() => void save("removeOpenAIKey")}>Remove</button> : null}</div>
      </section>
      <section className="settings-section">
        <div className="settings-section__heading"><div><h3>X bearer token <span>(optional)</span></h3><p>Without one, X links use OpenAI web search.</p></div>{state(status.xBearerConfigured)}</div>
        <div className="settings-credential"><input aria-label="X bearer token" type="password" value={x} onChange={(event) => setX(event.target.value)} placeholder={status.xBearerConfigured ? "Enter a replacement token" : "Enter bearer token"} /><button type="button" className="settings-action--primary" disabled={!x} onClick={() => void save("replaceXBearerToken", { value: x })}>Save token</button>{status.xBearerConfigured ? <button type="button" className="settings-action--danger" onClick={() => void save("removeXBearerToken")}>Remove</button> : null}</div>
      </section>
    </div>
    <p className="settings-footnote">Secrets are stored only in the ignored local settings file.</p>
  </FocusDialog>;
}

export default function App() {
  const [status, setStatus] = useState({ destinations: [], openaiConfigured: false, xBearerConfigured: false });
  const [markdown, setMarkdown] = useState(""); const [view, setView] = useState("raw"); const [attachments, setAttachments] = useState([]); const [destination, setDestination] = useState(""); const [destinationStatus, setDestinationStatus] = useState("loading"); const [settings, setSettings] = useState(false); const [activeAttachmentId, setActiveAttachmentId] = useState(null); const [pending, setPending] = useState(null); const [sendState, setSendState] = useState("idle"); const [generationState, setGenerationState] = useState("idle"); const [error, setError] = useState(""); const [attachmentError, setAttachmentError] = useState(""); const [refusal, setRefusal] = useState("");
  const attachmentsRef = useRef([]); const viewerOpener = useRef(null); const settingsOpener = useRef(null); const refusalOpener = useRef(null);
  const previews = useLinkPreviews(view === "rendered" ? markdown : "");
  const activeAttachment = attachments.find((item) => item.id === activeAttachmentId);
  const isBusy = sendState === "sending" || generationState === "generating";
  const generationReason = generationCompatibilityReason(attachments) || (!hasPostContent(markdown, attachments) ? "Add text, a link, or an image before generating." : "");
  const refresh = async (next) => { const result = next ?? await api("/api/settings"); setStatus(result); setDestination((current) => result.destinations.includes(current) ? current : result.destinations.includes("Test") ? "Test" : result.destinations[0] || ""); setDestinationStatus("ready"); return result; };
  useEffect(() => { refresh().catch((reason) => { setDestinationStatus("error"); setError(reason.message); }); }, []);
  useEffect(() => { attachmentsRef.current = attachments; }, [attachments]);
  const resetStatus = () => { if (sendState !== "sending") setSendState("idle"); if (generationState !== "generating") setGenerationState("idle"); };
  const addImages = async (files) => {
    if (!files.length) return; const current = attachmentsRef.current; const selection = imageSelectionError(current.map((item) => item.file), files); if (selection) { setAttachmentError(selection); return; }
    try {
      const types = await Promise.all(files.map(detectedImageType)); const invalid = types.findIndex((type, index) => type !== files[index].type); if (invalid >= 0) { setAttachmentError(`“${files[invalid].name || "Unnamed image"}” is not a supported PNG, JPEG, GIF, WebP, or BMP image.`); return; }
      const next = await Promise.all(files.map(async (file, index) => {
        const dataUrl = await fileDataUrl(file);
        return {
          id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${index}`,
          name: file.name || `pasted-image-${current.length + index + 1}`,
          file,
          previewUrl: dataUrl,
          dataUrl,
          generationGif: types[index] === "image/gif" ? await inspectGifAnimation(file) : null,
        };
      }));
      const latest = attachmentsRef.current; const latestError = imageSelectionError(latest.map((item) => item.file), files); if (latestError) { setAttachmentError(latestError); return; }
      const updated = [...latest, ...next]; attachmentsRef.current = updated; setAttachments(updated); setAttachmentError(""); resetStatus();
    } catch { setAttachmentError("An image could not be validated or previewed."); }
  };
  const remove = (id) => { const updated = attachmentsRef.current.filter((item) => item.id !== id); attachmentsRef.current = updated; setAttachments(updated); setAttachmentError(""); resetStatus(); };
  const reorder = (sourceId, targetId) => { const updated = [...attachmentsRef.current]; const from = updated.findIndex((item) => item.id === sourceId); const to = updated.findIndex((item) => item.id === targetId); if (from < 0 || to < 0 || from === to) return; const [item] = updated.splice(from, 1); updated.splice(to, 0, item); attachmentsRef.current = updated; setAttachments(updated); resetStatus(); };
  const openAttachment = (id, opener) => { viewerOpener.current = opener; setActiveAttachmentId(id); };
  const closeAttachment = () => { setActiveAttachmentId(null); window.requestAnimationFrame(() => viewerOpener.current?.isConnected && viewerOpener.current.focus()); };
  const navigate = (delta) => { const index = attachments.findIndex((item) => item.id === activeAttachmentId); setActiveAttachmentId(attachments[(index + delta + attachments.length) % attachments.length]?.id ?? null); };
  const generate = async () => { if (isBusy || generationReason || !status.openaiConfigured) return; const before = markdown; setError(""); setGenerationState("generating"); try { const result = await api("/api/generate", { markdown: before, images: attachments.map((item) => item.dataUrl) }); if (result.outcome === "inaccessible") { refusalOpener.current = document.activeElement; setRefusal(result.detail || "The page content could not be accessed."); } else if (result.outcome === "success") setMarkdown(markdownAfterGeneration(before, result)); else throw new Error("Generation did not complete."); } catch (reason) { setError(reason.message); setGenerationState("error"); return; } setGenerationState("idle"); };
  const send = async (snapshot) => { setPending(null); setSendState("sending"); setError(""); try { await api("/api/post", { destination: snapshot.destination, message: snapshot.message, images: snapshot.attachments.map((item) => item.dataUrl) }); setMarkdown(""); attachmentsRef.current = []; setAttachments([]); setSendState("sent"); } catch (reason) { setError(reason.message); setSendState("error"); } };
  const beginSend = () => { if (isBusy || !destination || !hasPostContent(markdown, attachments)) return; const snapshot = { destination, message: markdown, attachments: [...attachments] }; if (destination === "Test") void send(snapshot); else setPending(snapshot); };
  const sendLabel = sendState === "sending" ? "Sending…" : sendState === "sent" ? `Sent as ${destination}` : sendState === "error" ? "Try send again" : destination === "Test" ? "Send to Test" : `Send as ${destination}`;
  const renderedEmpty = !markdown.trim() && !attachments.length;
  return <main className="workspace"><header className="topbar"><h1>Post to Discord</h1><button className="settings-button" type="button" ref={settingsOpener} onClick={() => setSettings(true)}>Settings</button></header><section className="editor" aria-label="Post editor"><div className="editor__shell"><div className={`editor__surface${attachments.length ? " editor__surface--has-attachments" : ""}`} aria-busy={isBusy} onPaste={(event) => { const files = Array.from(event.clipboardData?.items ?? []).filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean); if (files.length && !isBusy) { event.preventDefault(); void addImages(files); } }}><div className="editor__content-frame">{view === "raw" ? <textarea className="editor__textarea editor__content" aria-label="Post body Markdown" value={markdown} placeholder="Start writing..." maxLength={2000} disabled={isBusy} onChange={(event) => { setMarkdown(event.target.value); resetStatus(); }} /> : <article className={`editor__preview editor__content${renderedEmpty ? " editor__preview--empty" : ""}`} aria-label="Rendered post body">{markdown.trim() ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown> : renderedEmpty ? <p className="editor__empty">:(</p> : null}<RenderedAttachments attachments={attachments} disabled={isBusy} onOpen={openAttachment} />{markdown.trim() ? <LinkPreviews previews={previews} /> : null}</article>}</div><AttachmentDrawer attachments={attachments} disabled={isBusy} onOpen={openAttachment} onRemove={remove} onReorder={reorder} /><label className="attachment-picker" title="Add up to 10 images (10 MiB each)"><input className="sr-only" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" multiple aria-label="Add up to 10 images, 10 MiB each" disabled={isBusy} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; void addImages(files); }} /><PlusIcon /></label></div></div><div className="editor__controls"><div className="editor__destination"><DestinationSelector destinations={status.destinations} selected={destination} status={destinationStatus} disabled={isBusy || destinationStatus !== "ready"} onSelect={(name) => { setDestination(name); resetStatus(); }} /></div><ViewSwitch activeView={view} disabled={isBusy} onChange={setView} /><div className="editor__actions"><button className="generate-button" type="button" data-state={generationState} disabled={isBusy || !status.openaiConfigured || Boolean(generationReason)} aria-describedby={generationReason ? "generate-disabled-reason" : undefined} onClick={() => void generate()}>{generationState === "generating" ? "Generating…" : "Generate"}</button><button className="send-button" type="button" data-state={sendState} disabled={isBusy || !destination || !hasPostContent(markdown, attachments)} onClick={beginSend}><span className="send-button__label" key={sendLabel}>{sendLabel}</span></button></div></div><span className="sr-only" id="generate-disabled-reason" aria-live="polite">{generationReason}</span>{error ? <p className="generation-error" role="status" aria-live="polite">{error}</p> : null}</section>{settings ? <Settings status={status} update={refresh} close={() => { setSettings(false); window.requestAnimationFrame(() => settingsOpener.current?.focus()); }} /> : null}{activeAttachment ? <AttachmentViewer attachment={activeAttachment} onClose={closeAttachment} onRemove={(id) => { remove(id); closeAttachment(); }} onPrevious={() => navigate(-1)} onNext={() => navigate(1)} canNavigate={attachments.length > 1} /> : null}{pending ? <ConfirmationDialog destination={pending.destination} attachments={pending.attachments} isSending={sendState === "sending"} onCancel={() => setPending(null)} onConfirm={() => void send(pending)} /> : null}{refusal ? <FocusDialog label="Generation stopped" onClose={() => { setRefusal(""); window.requestAnimationFrame(() => refusalOpener.current?.focus()); }} className="refusal-dialog"><h2>Generation stopped</h2><p role="alert">Generation stopped because page content could not be accessed. {refusal}</p></FocusDialog> : null}<AttachmentErrorPopup message={attachmentError} onDismiss={() => setAttachmentError("")} /></main>;
}
