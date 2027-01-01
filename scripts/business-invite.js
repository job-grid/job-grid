import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
});
const invitationId = new URLSearchParams(location.search).get("invitation");
const button = document.querySelector("#invite-accept");
const status = document.querySelector("#invite-status");
let session = null;

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(invitationId || "")) {
  status.textContent = "This invitation link is incomplete or invalid. Ask the organisation owner to send a new invitation.";
} else {
  const { data, error } = await supabase.auth.getSession();
  session = data.session;
  if (error || !session?.access_token) {
    status.textContent = "Open this page from the invitation email, then sign in or finish email verification.";
  } else {
    status.textContent = "Signed in as " + (session.user?.email || "your account") + ". Select Accept invitation to continue.";
    button.disabled = false;
  }
}

button.addEventListener("click", async () => {
  if (!session?.access_token || !invitationId) return;
  button.disabled = true;
  status.textContent = "Verifying your invitation…";
  try {
    const response = await fetch(SUPABASE_URL + "/functions/v1/business-manager", {
      method: "POST",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "accept_invitation", invitation_id: invitationId }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Invitation could not be accepted.");
    status.textContent = "Invitation accepted. Your employer membership is now active.";
    button.hidden = true;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Invitation could not be accepted. Ask the owner to check it.";
    button.disabled = false;
  }
});
