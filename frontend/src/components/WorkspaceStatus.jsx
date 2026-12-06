export default function WorkspaceStatus({ failed, expired, retry }) {
  if (expired || failed) {
    return (
      <div className="dip-status" role="status">
        {expired ? "This workspace has expired." : "The workspace service is temporarily unavailable."}
        <button className="dip-text-link" type="button" onClick={retry}>{expired ? "Start a new guest workspace" : "Try again"}</button>
      </div>
    );
  }
  return <p className="dip-status" role="status">Opening your workspace…</p>;
}
