import { useState } from "react";
import { portalRequest } from "../services/portalApi";
import { portalLink } from "../services/portalRoutes";
import PageHero from "./PageHero";

export default function LoginPage({ next, onLoginSuccess }) {
  const [signUp, setSignUp] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const submit = async event => {
    event.preventDefault();
    setError("");
    const details = new FormData(event.currentTarget);
    const body = { email: details.get("email").trim(), password: details.get("password") };
    if (signUp) body.name = details.get("name").trim();
    setPending(true);
    try {
      const data = await portalRequest(signUp ? "/api/signup" : "/api/login", { body });
      await onLoginSuccess({ ...data.user, accessToken: data.accessToken });
    } catch (cause) {
      const message = cause.status === 401
        ? "Invalid email or password."
        : cause.status ? cause.message : "The sign-in service is unavailable. Please try again.";
      setError(message);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <PageHero title={signUp ? "Create an account" : "Sign in to DiplomAI"}>
        <p>Use an account to keep your recordings and reviews across visits.</p>
      </PageHero>
      <div className="dip-wrap dip-inner-page">
        <section className="dip-signin">
          <form onSubmit={submit}>
            {signUp && <label>Full name<input name="name" autoComplete="name" required maxLength={120} /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" required /></label>
            <label>Password<input name="password" type="password" autoComplete={signUp ? "new-password" : "current-password"} minLength={6} required /></label>
            {error && <p className="dip-status" role="alert">{error}</p>}
            <button className="dip-button" type="submit" disabled={pending}>{pending ? "Please wait…" : signUp ? "Create account" : "Sign in"}</button>
          </form>
          <div className="dip-auth-links">
            <button type="button" className="dip-text-link" onClick={() => { setSignUp(value => !value); setError(""); }}>
              {signUp ? "Already have an account? Sign in" : "Create an account"}
            </button>
            <a className="dip-text-link" href={portalLink(next)}>Continue as a guest</a>
          </div>
        </section>
      </div>
    </>
  );
}
