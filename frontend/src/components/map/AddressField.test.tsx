// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeoPoint } from '@/components/workflow/state';

const mapbox = vi.hoisted(() => ({ suggestPlaces: vi.fn(), retrievePlace: vi.fn() }));
vi.mock('@/lib/mapbox', () => ({
  MAPBOX_TOKEN: 'test-token', newSessionToken: () => 'session',
  suggestPlaces: mapbox.suggestPlaces, retrievePlace: mapbox.retrievePlace,
}));
const { default: AddressField } = await import('./AddressField');

let root: Root | undefined;
const container = document.createElement('div');
const changes = vi.fn<(text: string, point: GeoPoint | null) => void>();
const latest = () => { const [text, point] = changes.mock.lastCall ?? ['', null]; return { text, point }; };

function Harness() {
  const [state, setState] = useState<{ text: string; point: GeoPoint | null }>({ text: '', point: null });
  return createElement(AddressField, { label: 'Destination 1', placeholder: '', text: state.text, point: state.point,
    onChange: (text: string, point: GeoPoint | null) => { changes(text, point); setState({ text, point }); } });
}
const input = () => container.querySelector('input') as HTMLInputElement;
const options = () => [...container.querySelectorAll('[role="option"]')];
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const waitForDebounce = () => act(() => new Promise(resolve => setTimeout(resolve, 300)));

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  changes.mockReset();
  mapbox.suggestPlaces.mockReset().mockImplementation(async (q: string) => [{ mapboxId: `id-${q}`, name: `${q} result`, detail: 'Toronto' }]);
  mapbox.retrievePlace.mockReset();
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Harness)));
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

it('hides suggestions for the previous text as soon as the text changes', async () => {
  await type('King St');
  await waitForDebounce();
  expect(options().map(o => o.textContent)).toEqual(['King St resultToronto']);
  await type('King St W');
  // Before the new search returns, nothing from "King St" can be picked.
  expect(options()).toEqual([]);
  await waitForDebounce();
  expect(options().map(o => o.textContent)).toEqual(['King St W resultToronto']);
});

it('ignores a slow address lookup once the user has typed something newer', async () => {
  let resolve!: (place: { name: string; address: string; coordinates: [number, number] }) => void;
  mapbox.retrievePlace.mockReturnValue(new Promise(r => { resolve = r; }));
  await type('King St');
  await waitForDebounce();
  await act(async () => { options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  await type('Queen St');
  await act(async () => resolve({ name: 'King St', address: '100 King St W', coordinates: [-79.38, 43.65] }));
  expect(input().value).toBe('Queen St');
  expect(latest()).toEqual({ text: 'Queen St', point: null });
});

it('uses a picked suggestion when nothing was typed after it', async () => {
  mapbox.retrievePlace.mockResolvedValue({ name: 'City Hall', address: '100 Queen St W', coordinates: [-79.38, 43.65] });
  await type('City Hall');
  await waitForDebounce();
  await act(async () => { options()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  expect(latest()).toEqual({ text: 'City Hall, 100 Queen St W', point: { lng: -79.38, lat: 43.65 } });
});
