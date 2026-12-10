import { Component, type ErrorInfo, type ReactNode } from "react";
import { getT } from "../i18n";
import { record } from "../lib/logs";

/**
 * An error while drawing the page: a message and a reload button instead of an empty (black) window, and the error
 * in the log, so it can be exported from Settings > Advanced after the reload.
 */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    record("error", ["Page crashed:", error, info.componentStack ?? ""]);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = getT();
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-bg p-6 text-center text-fg">
        <h1 className="text-lg font-semibold">{t.settings.crashTitle}</h1>
        <p className="max-w-sm text-sm text-fg-2">{t.settings.crashBody}</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="h-11 rounded-full bg-accent px-6 font-semibold text-accent-ink"
        >
          {t.settings.reload}
        </button>
      </main>
    );
  }
}
