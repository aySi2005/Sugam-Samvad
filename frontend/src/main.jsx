import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import PortalErrorBoundary, { PortalUnavailable } from "./components/PortalErrorBoundary";
import "./index.css";

const root = createRoot(document.getElementById("root"));
import("./App.jsx").then(({ default: App }) => {
  root.render(<StrictMode><PortalErrorBoundary><App /></PortalErrorBoundary></StrictMode>);
}).catch(error => {
  if (import.meta.env.DEV) console.error(error);
  root.render(<PortalUnavailable />);
});
