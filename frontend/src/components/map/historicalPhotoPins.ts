import mapboxgl from "mapbox-gl";
import { displayCaptureDate, type HistoricalPhoto } from "@/lib/historicalPhotos";
import styles from "./MapView.module.css";

export function mountHistoricalPhotoPins(map: mapboxgl.Map, groups: HistoricalPhoto[][], onPreview: () => void) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let popup: mapboxgl.Popup | undefined;
  const card = document.createElement("div");
  const content = document.createElement("article");
  let active: HTMLButtonElement | undefined;
  let pinned = false;
  let dismissTimer: ReturnType<typeof setTimeout> | undefined;

  function close() {
    clearTimeout(dismissTimer);
    popup?.remove();
    popup = undefined;
    active?.setAttribute("aria-expanded", "false");
    active = undefined;
    pinned = false;
  }

  function closeAfterExit() {
    if (!pinned) {
      clearTimeout(dismissTimer);
      dismissTimer = setTimeout(close, 180);
    }
  }

  card.addEventListener("pointerenter", () => clearTimeout(dismissTimer), options);
  card.addEventListener("pointerleave", closeAfterExit, options);
  card.addEventListener("focusin", () => clearTimeout(dismissTimer), options);
  card.addEventListener("focusout", event => {
    if (!card.contains(event.relatedTarget as Node | null)) closeAfterExit();
  }, options);
  const container = map.getContainer();
  container.addEventListener("pointerdown", event => {
    if (active && !active.contains(event.target as Node) && !card.contains(event.target as Node)) close();
  }, options);
  container.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !active) return;
    const trigger = active;
    close();
    trigger.focus();
    event.stopPropagation();
  }, options);

  const markers = groups.map(photos => {
    const first = photos[0];
    const button = document.createElement("button");
    button.type = "button";
    button.className = styles.photoPin;
    // Mapbox defaults custom markers to role="img".
    button.setAttribute("role", "button");
    button.textContent = photos.length > 1 ? String(photos.length) : "●";
    button.setAttribute("aria-label", `${photos.length} historical ${photos.length === 1 ? "photo" : "photos"} near ${first.title}`);
    button.setAttribute("aria-expanded", "false");
    const image = document.createElement("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    const unavailable = document.createElement("p");
    unavailable.textContent = "Photo unavailable";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = styles.photoDismiss;
    dismiss.setAttribute("aria-label", "Close photo preview");
    dismiss.textContent = "Close";
    dismiss.addEventListener("click", () => {
      close();
      button.focus();
    }, options);
    const title = document.createElement("strong");
    const details = document.createElement("p");
    const description = document.createElement("p");
    const significance = document.createElement("p");
    const historySource = document.createElement("a");
    historySource.target = "_blank";
    historySource.rel = "noreferrer";
    historySource.textContent = "Historical context source";
    const source = document.createElement("a");
    source.target = "_blank";
    source.rel = "noreferrer";
    const licence = document.createElement("a");
    licence.target = "_blank";
    licence.rel = "noreferrer";
    const attribution = document.createElement("p");
    attribution.append(source, " · ", licence);
    const navigation = document.createElement("div");
    const previous = document.createElement("button");
    const next = document.createElement("button");
    const position = document.createElement("span");
    previous.type = next.type = "button";
    previous.textContent = "Previous";
    next.textContent = "Next";
    position.setAttribute("aria-live", "polite");
    navigation.append(previous, position, next);
    let index = 0;

    image.addEventListener("error", () => {
      image.hidden = true;
      unavailable.hidden = false;
    }, options);

    function renderPhoto() {
      const photo = photos[index];
      image.hidden = false;
      unavailable.hidden = true;
      image.alt = photo.title;
      image.src = photo.thumbnail;
      title.textContent = photo.title;
      const context = photo.context;
      details.textContent = [displayCaptureDate(photo.dateRange), context?.category, context?.location]
        .filter(Boolean).join(" · ");
      significance.textContent = [context?.significance, context?.eventDate && `Milestone (${context.eventDate}).`]
        .filter(Boolean).join(" ");
      significance.hidden = !significance.textContent;
      historySource.hidden = !context?.evidenceUrl;
      if (context?.evidenceUrl) historySource.href = context.evidenceUrl;
      else historySource.removeAttribute("href");
      description.textContent = photo.description;
      description.hidden = !photo.description || photo.description === photo.title;
      source.href = photo.source;
      source.textContent = photo.credit;
      licence.href = photo.licenceUrl;
      licence.textContent = photo.licence;
      position.textContent = `${index + 1} / ${photos.length}`;
    }

    previous.addEventListener("click", () => {
      index = (index + photos.length - 1) % photos.length;
      renderPhoto();
    }, options);
    next.addEventListener("click", () => {
      index = (index + 1) % photos.length;
      renderPhoto();
    }, options);

    function open() {
      close();
      onPreview();
      active = button;
      button.setAttribute("aria-expanded", "true");
      index = 0;
      renderPhoto();
      content.replaceChildren(image, unavailable, title, details, description, significance, historySource, attribution);
      if (photos.length > 1) content.append(navigation);
      card.replaceChildren(content, dismiss);
      const point = map.project(first.coordinates);
      const { clientWidth, clientHeight } = container;
      const side = point.x < clientWidth / 2 ? "left" : "right";
      // A side anchor can clip the controls on mobile even when the pin is centred.
      const vertical = point.y < clientHeight / 2 ? "top" : "bottom";
      const anchor = clientWidth < 520 ? vertical
        : point.y >= 215 && point.y <= clientHeight - 150 ? side : undefined;
      popup = new mapboxgl.Popup({
        anchor, closeButton: false, closeOnClick: false, focusAfterOpen: false, offset: 22,
        maxWidth: "none", className: styles.photoPopup,
      })
        .setLngLat(first.coordinates).setDOMContent(card).addTo(map);
    }

    button.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse" || (pinned && active !== button)) return;
      clearTimeout(dismissTimer);
      if (active !== button) open();
    }, options);
    button.addEventListener("pointerleave", closeAfterExit, options);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (active === button && pinned) {
        close();
        return;
      }
      if (active !== button) open();
      clearTimeout(dismissTimer);
      pinned = true;
      // The popup is appended after the map canvas, so move keyboard focus to its content.
      if (event.detail === 0) source.focus();
    }, options);

    return new mapboxgl.Marker({ element: button, anchor: "center" }).setLngLat(first.coordinates).addTo(map);
  });

  return () => {
    listeners.abort();
    close();
    for (const marker of markers) marker.remove();
  };
}
