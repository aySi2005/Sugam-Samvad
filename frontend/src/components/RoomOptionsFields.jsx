export default function RoomOptionsFields({ options, onChange }) {
  const update = (key, value) => onChange({ ...options, [key]: value });
  return (
    <div className="dip-room-options">
      <label><input type="checkbox" checked={options.recording} onChange={e => update("recording", e.target.checked)} /> Save new transcript entries</label>
      <label><input type="checkbox" checked={options.external_processing} onChange={e => update("external_processing", e.target.checked)} /> Allow online speech recognition and translation</label>
      <label><input type="checkbox" checked={options.allow_guests} onChange={e => update("allow_guests", e.target.checked)} /> Allow participants to join without an account</label>
      <label>Saved transcript and minutes access
        <select value={options.transcript_access} onChange={e => update("transcript_access", e.target.value)}>
          <option value="participants">Joined participants</option>
          <option value="host">Host only</option>
        </select>
      </label>
      <label>Retention for saved statements
        <select value={options.retention_hours} onChange={e => update("retention_hours", Number(e.target.value))}>
          <option value="0">Keep until retention is changed</option>
          <option value="24">24 hours</option>
          <option value="168">7 days</option>
          <option value="720">30 days</option>
        </select>
      </label>
      <p className="dip-feed-date">Stopping storage applies to new statements. A shorter retention period can immediately remove older material and its approved minutes.</p>
    </div>
  );
}
