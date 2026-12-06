import { useState } from "react";
import { INPUT_LANGUAGE_NAMES, LANGUAGE_CODES, RTL_LANGUAGE_CODES } from "../data/portalData";
import { usePortalResource } from "../hooks/usePortalResource";
import { formatPublicationDate, portalRequest } from "../services/portalApi";
import { portalLink } from "../services/portalRoutes";
import PageHero from "./PageHero";
import WorkspaceStatus from "./WorkspaceStatus";
import "./AmbiguityDashboard.css";

const SEVERITY = {
  high: "High risk",
  "medium-high": "Elevated risk",
  medium: "Medium risk",
  low: "Low risk",
  clear: "No rule matched",
  unassessed: "Unassessed",
};

function LanguageSelect({ name, label }) {
  return (
    <label>{label}
      <select name={name}>
        {Object.entries(LANGUAGE_CODES).map(([language, code]) => <option key={code} value={code}>{language}</option>)}
      </select>
    </label>
  );
}

function ReviewForm({ token, onAnalyze }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await portalRequest("/api/analysis/reviews", { token, body });
      setMessage("Statement analyzed and saved.");
      form.reset();
      onAnalyze(result);
    } catch (cause) {
      setError(cause.status ? cause.message : "The analysis service is unavailable. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="dip-review dip-analysis-panel">
      <summary>Analyze a statement</summary>
      <form onSubmit={submit}>
        <div className="dip-review-grid">
          <div>
            <LanguageSelect name="source_language" label="Original language" />
            <label>Original statement
              <textarea name="transcript" rows="4" required maxLength={5000} dir="auto" />
            </label>
          </div>
          <div>
            <LanguageSelect name="target_language" label="Translation language" />
            <label>Translation to compare (optional)
              <textarea name="translated_text" rows="4" maxLength={5000} dir="auto" />
            </label>
          </div>
        </div>
        <details className="dip-optional-context">
          <summary>Add context (optional)</summary>
          <div className="dip-context-inputs">
            <label>Speaker and audience<input name="participants" maxLength={500} /></label>
            <label>Relationship or geopolitical setting<input name="relationship" maxLength={700} /></label>
            <label>Previous statement or terminology<input name="prior_statements" maxLength={1000} /></label>
          </div>
        </details>
        <button className="dip-button" type="submit" disabled={saving}>{saving ? "Analyzing…" : "Analyze and save"}</button>
        {error && <p className="dip-status" role="alert">{error}</p>}
        {message && <p className="dip-status" role="status">{message}</p>}
      </form>
    </details>
  );
}

function MeterRow({ label, value, total, tone }) {
  return (
    <div className="dip-meter-row">
      <div><span>{label}</span><strong>{value}</strong></div>
      <div className="dip-meter-track" aria-hidden="true">
        <div className={"dip-meter-fill " + (tone || "")} style={{ width: (total ? (value / total) * 100 : 0) + "%" }} />
      </div>
    </div>
  );
}

function Overview({ data }) {
  const metrics = [
    ["Statements analyzed", data.totalStatements, ""],
    ["High risk", data.highRiskStatements, "high"],
    ["Medium or elevated risk", data.mediumRiskStatements, "medium"],
    ["Low risk", data.lowRiskStatements, "low"],
  ];
  const signals = [
    ["Ambiguous wording", data.ambiguityCount],
    ["Translation differences", data.translationUncertaintyCount],
    ["Attribution risk", data.attributionRiskCount],
    ["Escalatory language", data.escalatoryLanguageCount],
  ];
  const trend = data.trends.slice(-14);
  const maxDay = Math.max(1, ...trend.map(item => item.analyzed));

  return (
    <>
      <dl className="dip-metrics">
        {metrics.map(([label, value, tone]) => (
          <div key={label} className={tone}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <dl className="dip-signal-strip">
        {signals.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {data.totalStatements > 0 && (
        <div className="dip-analysis-charts">
          <section className="dip-analysis-panel">
            <h2>Risk distribution</h2>
            <p>Severity of saved statements</p>
            <MeterRow label="High" value={data.highRiskStatements} total={data.totalStatements} tone="high" />
            <MeterRow label="Medium or elevated" value={data.mediumRiskStatements} total={data.totalStatements} tone="medium" />
            <MeterRow label="Low" value={data.lowRiskStatements} total={data.totalStatements} tone="low" />
          </section>
          <section className="dip-analysis-panel">
            <h2>Findings by category</h2>
            <p>Statements flagged by each check</p>
            {Object.entries(data.findingCounts).map(([category, value]) => <MeterRow key={category} label={category} value={value} total={data.totalStatements} />)}
          </section>
          <section className="dip-analysis-panel">
            <h2>Ambiguity over time</h2>
            <p>Flagged and analyzed statements on recent active days (UTC)</p>
            <div className="dip-trend-list">
              {trend.map(item => (
                <div className="dip-trend-row" key={item.date}>
                  <time dateTime={item.date}>{formatPublicationDate(item.date)}</time>
                  <div className="dip-meter-track" aria-hidden="true">
                    <div className="dip-day-volume" style={{ width: (item.analyzed / maxDay) * 100 + "%" }} />
                    <div className="dip-meter-fill" style={{ width: (item.count / maxDay) * 100 + "%" }} />
                  </div>
                  <span aria-label={item.count + " flagged out of " + item.analyzed}>{item.count} / {item.analyzed}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function Severity({ level }) {
  return <span className={"dip-severity " + level}>{SEVERITY[level] || level}</span>;
}

function HighlightedText({ text, terms }) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const term of new Set(terms.filter(Boolean))) {
    const needle = term.toLowerCase();
    let index = lower.indexOf(needle);
    while (index !== -1) {
      hits.push([index, index + needle.length]);
      index = lower.indexOf(needle, index + needle.length);
    }
  }

  let offset = 0;
  const spans = [];
  for (const [start, end] of hits.sort(([first, firstEnd], [second, secondEnd]) => first - second || secondEnd - firstEnd)) {
    if (start < offset) continue;
    spans.push(text.slice(offset, start), <mark key={start}>{text.slice(start, end)}</mark>);
    offset = end;
  }
  return <>{spans}{text.slice(offset)}</>;
}

function StatementDetails({ statement }) {
  const [targetLanguage, setTargetLanguage] = useState(statement.comparisons[0]?.language || "");
  const comparison = statement.comparisons.find(item => item.language === targetLanguage) || statement.comparisons[0];
  const matches = statement.findings.flatMap(finding => finding.terms);
  const risk = statement.riskAnalysis;
  const sourceCode = statement.sourceLanguage;
  const targetCode = LANGUAGE_CODES[comparison?.language] || comparison?.language;
  const sourceModalTerms = Object.values(comparison?.sourceModality || {}).flat();
  const targetModalTerms = Object.values(comparison?.targetModality || {}).flat();

  return (
    <div className="dip-statement-detail">
      <section className="dip-analysis-panel">
        <div className="dip-detail-head">
          <h2>Statement assessment</h2>
          <Severity level={risk.risk_level} />
        </div>
        <div className="dip-item-meta">
          <time dateTime={statement.createdAt}>{formatPublicationDate(statement.createdAt)}</time>
          <span>{INPUT_LANGUAGE_NAMES[sourceCode] || sourceCode}</span>
          <span>{statement.origin === "review" ? "Manual review" : statement.origin === "session" ? "Multi-device interpretation" : "Live interpretation"}</span>
          {Number.isFinite(risk.risk_score) && <span>Rule score {risk.risk_score}</span>}
        </div>
        <blockquote dir={RTL_LANGUAGE_CODES.has(sourceCode) ? "rtl" : "auto"} lang={sourceCode === "auto" ? undefined : sourceCode}>
          <HighlightedText text={statement.transcript} terms={matches} />
        </blockquote>
        <p className="dip-method">{statement.coverage}</p>
      </section>
      <section className="dip-analysis-panel">
        <h2>Risk and ambiguity findings</h2>
        <div className="dip-finding-list">
          {statement.findings.map(finding => (
            <div className="dip-finding" key={finding.id}>
              <header><h3>{finding.title}</h3><Severity level={finding.level} /></header>
              {finding.terms.length ? (
                <>
                  <p className="dip-finding-terms">{finding.terms.map(term => <mark key={term} dir="auto">{term}</mark>)}</p>
                  <p>{finding.explanation}</p>
                  <dl>
                    <dt>Possible reading</dt><dd>{finding.interpretation}</dd>
                    <dt>Suggested clarification</dt><dd>{finding.clarification}</dd>
                  </dl>
                </>
              ) : <p>{finding.basis}</p>}
              {finding.terms.length > 0 && <small>{finding.basis} · Requires review</small>}
            </div>
          ))}
        </div>
      </section>
      <section className="dip-analysis-panel dip-comparison">
        <div className="dip-detail-head">
          <h2>Translation comparison</h2>
          {comparison && (
            <label>Target language
              <select value={comparison.language} onChange={event => setTargetLanguage(event.target.value)}>
                {statement.comparisons.map(item => <option key={item.language}>{item.language}</option>)}
              </select>
            </label>
          )}
        </div>
        {comparison ? (
          <div className="dip-comparison-grid">
            <div>
              <h3>Original statement</h3>
              <p dir={RTL_LANGUAGE_CODES.has(sourceCode) ? "rtl" : "auto"}>
                <HighlightedText text={statement.transcript} terms={[...comparison.missingNumbers, ...sourceModalTerms]} />
              </p>
            </div>
            <div>
              <h3>Translated statement</h3>
              <p dir={RTL_LANGUAGE_CODES.has(targetCode) ? "rtl" : "auto"} lang={targetCode}>
                <HighlightedText text={comparison.text} terms={[...comparison.addedNumbers, ...targetModalTerms]} />
              </p>
            </div>
            <div>
              <h3>Identified risk</h3>
              {!comparison.flagged && <p>No numeric or matched wording difference detected. Meaning and tone require review.</p>}
              {(comparison.missingNumbers.length > 0 || comparison.addedNumbers.length > 0) && <p>Numeric tokens differ. Check the amount, date or percentage against the original.</p>}
              {comparison.missingNumbers.length > 0 && <p>Original only: {comparison.missingNumbers.join(", ")}</p>}
              {comparison.addedNumbers.length > 0 && <p>Translation only: {comparison.addedNumbers.join(", ")}</p>}
              {sourceModalTerms.length > 0 && <p>Wording may change the degree of commitment or certainty. Review the highlighted expressions.</p>}
            </div>
          </div>
        ) : <p>No translation is available for this statement. You can supply one when submitting a manual review.</p>}
      </section>
      <section className="dip-analysis-panel">
        <h2>Contextual interpretation</h2>
        <p>These questions describe possible readings. Context supplied by a reviewer is reported as their input.</p>
        <dl className="dip-context-checks">
          {statement.contextChecks.map(item => (
            <div key={item.title}>
              <dt>{item.title}</dt>
              <dd>{item.question}</dd>
              {item.input && <dd className="dip-context-note" dir="auto">{item.input}</dd>}
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

const statementKey = statement => statement.origin + "-" + statement.id;

export default function AmbiguityDashboard({ token, revision, workspaceStatus, restartWorkspace }) {
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState("");
  const [severity, setSeverity] = useState("");
  const { data, pending, error, retry } = usePortalResource(token ? "/api/analysis/summary" : null, token, revision + ":" + refresh);
  const statements = data?.statements?.filter(item => !severity || item.riskAnalysis.risk_level === severity) || [];
  const current = statements.find(item => statementKey(item) === selected) || statements[0];

  return (
    <>
      <PageHero title="Ambiguity Analysis" label="Diplomatic language review">
        <p>Review flagged wording, attribution, escalation and translation differences in your saved statements.</p>
      </PageHero>
      <div className="dip-wrap dip-inner-page dip-analysis">
        {!token || error?.status === 401 ? (
          token ? <WorkspaceStatus expired retry={restartWorkspace} /> : workspaceStatus
        ) : (
          <>
            {pending && <p className="dip-status" role="status">Loading statement analysis…</p>}
            {error && <div className="dip-status" role="alert">The analysis service could not load your statements. <button className="dip-text-link" type="button" onClick={retry}>Try again</button></div>}
            {data && <Overview data={data} />}
            <ReviewForm token={token} onAnalyze={result => {
              setSeverity("");
              setSelected(statementKey(result));
              setRefresh(value => value + 1);
            }} />
            {data?.totalStatements === 0 && (
              <div className="dip-empty">
                <h2>No statements analyzed yet</h2>
                <p>Submit a statement above or start a live interpretation to build your review history.</p>
                <a className="dip-text-link" href={portalLink("live")}>Open Live Interpretation</a>
              </div>
            )}
            {data?.totalStatements > 0 && (
              <div className="dip-statement-workspace">
                <aside className="dip-analysis-panel dip-statement-list">
                  <h2>Recent statements</h2>
                  <label>Severity
                    <select value={severity} onChange={event => setSeverity(event.target.value)}>
                      <option value="">All levels</option>
                      {["high", "medium-high", "medium", "low"].map(level => <option key={level} value={level}>{SEVERITY[level]}</option>)}
                    </select>
                  </label>
                  <div className="dip-statement-scroll">
                    {statements.map(statement => (
                      <button
                        type="button"
                        key={statementKey(statement)}
                        aria-pressed={statementKey(statement) === statementKey(current)}
                        onClick={() => setSelected(statementKey(statement))}
                      >
                        <span className="dip-item-meta">{formatPublicationDate(statement.createdAt)}</span>
                        <span className="dip-statement-snippet" dir="auto">{statement.transcript}</span>
                        <Severity level={statement.riskAnalysis.risk_level} />
                      </button>
                    ))}
                  </div>
                  {!current && <p>No recent statements match this severity.</p>}
                  {data.totalStatements > 100 && <p>The latest 100 statements are shown. Totals include all records.</p>}
                </aside>
                {current && <StatementDetails key={statementKey(current)} statement={current} />}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
