// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { PROFILE_KEY, clearProfile, readSession } from '@/components/workflow/state';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/map/AddressField', () => ({
  default: ({ label, hint, text, onChange }: { label: string; hint?: string; text: string; onChange: (text: string, point: { lng: number; lat: number }) => void }) =>
    createElement('div', null, hint, createElement('button', { type: 'button', 'data-label': label, onClick: () => onChange(label.startsWith('Destination 1') ? 'Toronto City Hall' : 'University of Toronto', { lng: -79.39, lat: 43.66 }) }, text || label)),
}));
const { default: ProfilePage } = await import('./page');
let root: Root | undefined;
const container = document.createElement('div');
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  act(() => clearProfile());
});

it('retains both resolved destinations when a new profile visit hydrates from an empty server snapshot', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  clearProfile();
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(ProfilePage)));
  for (const prefix of ['Destination 1', 'Destination 2']) {
    await act(async () => (container.querySelector(`button[data-label^="${prefix}"]`) as HTMLButtonElement).click());
  }
  expect(container.querySelector('button[type="submit"]')?.textContent).toContain('Find my neighbourhoods');
  expect(container.textContent).toContain('For example, your workplace, school, or another regular stop.');
  expect(container.textContent).toContain('For example, a second workplace, campus, or childcare.');
  expect(container.textContent).toContain('Travel to destination 1');
  expect(container.textContent).toContain('Travel to destination 2');
  const before = JSON.parse(readSession(PROFILE_KEY)!);
  expect(before.workPoint).toEqual({ lng: -79.39, lat: 43.66 });
  expect(before.schoolPoint).toEqual({ lng: -79.39, lat: 43.66 });
  act(() => root!.unmount());
  container.innerHTML = renderToString(createElement(ProfilePage));
  await act(async () => { root = hydrateRoot(container, createElement(ProfilePage)); });
  expect(container.querySelector('button[data-label^="Destination 1"]')?.textContent).toBe('Toronto City Hall');
  expect(container.querySelector('button[data-label^="Destination 2"]')?.textContent).toBe('University of Toronto');
  expect(JSON.parse(readSession(PROFILE_KEY)!)).toMatchObject({ workPoint: before.workPoint, schoolPoint: before.schoolPoint });
});
