// v1.14.81 (CALAHR item 3: "a reload gave a blank blue screen"): if anything throws while the app draws, show a clear message with
// Reload instead of an empty page. No names or data are shown or sent.
import { Component, type ComponentChildren } from 'preact';
import { beacon } from '../platform/beacon';

export class AppErrorBoundary extends Component<{ children?: ComponentChildren }, { failed: boolean }> {
  state = { failed: false };
  componentDidCatch(error: unknown) {
    this.setState({ failed: true });
    try {
      beacon('app_error', 'render_failed', { msg: error instanceof Error ? error.name : 'error' });
    } catch { /* never throw from here */ }
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div class="boot-fail" role="alert" data-testid="app-error">
        <p><b>The app hit a problem and stopped drawing.</b></p>
        <p>Nothing you marked is lost: unsent marks stay on this iPad and are sent after the reload.</p>
        <button type="button" class="btn btn--dark" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
