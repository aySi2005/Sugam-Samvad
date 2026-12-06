import { Component } from "react";

export function PortalUnavailable() {
  return <main style={{ maxWidth: "36rem", margin: "15vh auto", padding: "1.5rem" }}>
    <h1>Portal temporarily unavailable</h1>
    <p>Reload to try again.</p>
    <button type="button" onClick={() => window.location.reload()}>Reload portal</button>
  </main>;
}

export default class PortalErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    if (import.meta.env.DEV) console.error(error);
  }

  render() {
    return this.state.failed ? <PortalUnavailable /> : this.props.children;
  }
}
