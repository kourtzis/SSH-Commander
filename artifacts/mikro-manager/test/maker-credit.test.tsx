import { afterEach, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/contexts/theme-context';
import Login from '@/pages/login';
import { AppSidebar } from '@/components/layout/sidebar';

vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({
  login: async () => ({ totpRequired: true }), user: { username: 'test', role: 'admin' },
}) }));
vi.mock('@/components/fleet/health-lists', () => ({ useInbox: () => ({}) }));

let root: Root;
Element.prototype.scrollIntoView = vi.fn();
afterEach(() => {
  root.unmount();
  document.body.replaceChildren();
  document.documentElement.classList.remove('light');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function checkCredit(file: string) {
  const link = document.querySelector<HTMLAnchorElement>('a[href="https://itsf.tech"]')!;
  const image = link.querySelector('img')!;
  expect(image.src.endsWith(`/images/itsf/ITSF-${file}.svg`)).toBe(true);
  // The name appears only in the logo artwork and its alternative text.
  expect(link.textContent).toBe('Developed by');
  expect(image.alt).toBe('ITSF International');
  expect(link.tabIndex).toBe(0);
  link.focus();
  expect(document.activeElement).toBe(link);
}

for (const theme of ['dark', 'light']) {
  const suffix = theme === 'dark' ? '-Inverse' : '';
  for (const [width, height] of [[375, 360], [768, 700], [1280, 800]]) {
    it(`keeps the maker credit accessible at ${width}x${height} in ${theme} mode`, async () => {
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
      vi.stubGlobal('fetch', async () => new Response('[]'));
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(key => key === 'ssh-commander.theme' ? theme : null);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
      const client = new QueryClient();
      root = createRoot(document.body.appendChild(document.createElement('div')));
      const render = (content: React.ReactNode) => root.render(
        <QueryClientProvider client={client}><ThemeProvider>{content}</ThemeProvider></QueryClientProvider>
      );
      render(<Login />);
      await vi.waitFor(() => checkCredit(`International${suffix}`));
      document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(document.body.textContent).toContain('Back to sign in'));
      checkCredit(`International${suffix}`);
      render(<AppSidebar opener={{ current: null }} onSearch={() => {}} />);
      if (width < 768) {
        await vi.waitFor(() => expect(document.querySelector('[aria-label="Open menu"]')).toBeTruthy());
        document.querySelector<HTMLButtonElement>('[aria-label="Open menu"]')!.click();
      }
      await vi.waitFor(() => expect(document.querySelector('nav')).toBeTruthy());
      checkCredit(`International${suffix}`);
      expect(document.body.textContent).toContain('Sign Out');
      document.querySelector<HTMLButtonElement>('[data-testid="theme-toggle"]')!.click();
      await vi.waitFor(() => checkCredit(suffix ? 'International' : 'International-Inverse'));
    });
  }
}
