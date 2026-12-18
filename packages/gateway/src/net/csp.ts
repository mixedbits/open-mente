/**
 * The app's Content-Security-Policy (D151): sent by the gateway with every page of the app, and put in the built
 * pages as a meta tag (the web app's build reads it from here). The page reaches its own gateway and nothing else:
 * no remote script, style, image, font or connection, so even text shown wrongly can't make the app contact anyone.
 *
 * - `style-src 'unsafe-inline'`: React's `style` attributes and KaTeX's spacing; styles can't make requests here,
 *   since images and fonts are the gateway's or `data:` only.
 * - `frame-src 'self'`: the saved page as it looked (OV2) is a frame from the gateway, under its own policy (no
 *   network at all).
 * - `connect-src ipc: http://ipc.localhost`: the desktop shell's own channel, on this computer.
 */
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' ipc: http://ipc.localhost",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");
