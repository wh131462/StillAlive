import type { PropsWithChildren } from 'react';
import { ScrollViewStyleReset } from 'expo-router/html';

const earlyErrorLogger = `
window.addEventListener('error', function (event) {
  console.error('[desktop-early-error]', event.message, event.error && event.error.stack);
});
window.addEventListener('unhandledrejection', function (event) {
  var reason = event.reason;
  console.error('[desktop-unhandled-rejection]', reason && (reason.stack || reason.message) || reason);
});
`;

// Web-only HTML shell. The early error logger captures module evaluation
// failures before the app's own global error handler is installed.
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>仍在</title>
        <ScrollViewStyleReset />
        <script dangerouslySetInnerHTML={{ __html: earlyErrorLogger }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
