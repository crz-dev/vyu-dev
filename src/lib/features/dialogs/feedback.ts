// Feedback destinations and transport.
//
// Feedback is sent to a private service once one exists. Bug and feature
// reports open a prefilled GitHub issue; security reports go through GitHub
// private vulnerability reporting. Change REPO and FEEDBACK_ENDPOINT here.

const REPO = "crz-dev/vyu-dev";

export const ISSUE_URL = `https://github.com/${REPO}/issues/new`;
export const SECURITY_URL = `https://github.com/${REPO}/security/advisories/new`;

// Empty until the private feedback service exists.
const FEEDBACK_ENDPOINT = "";

export const FEEDBACK_CONFIGURED = FEEDBACK_ENDPOINT !== "";

export interface FeedbackPayload {
  schemaVersion: 1;
  appVersion: string;
  locale: string;
  ratings: {
    performance: number;
    reliability: number;
    uiClarity: number;
    overall: number;
  };
  features: Record<string, string>;
  painPoint: string;
  improvement: string;
  frequency: string;
  retention: string;
}

export class FeedbackNotConfiguredError extends Error {
  constructor() {
    super("feedback-endpoint-not-configured");
    this.name = "FeedbackNotConfiguredError";
  }
}

export async function submitFeedback(payload: FeedbackPayload): Promise<void> {
  if (!FEEDBACK_CONFIGURED) throw new FeedbackNotConfiguredError();

  const response = await fetch(FEEDBACK_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
}
