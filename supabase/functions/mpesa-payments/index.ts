import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("PAYMENT_ALLOWED_ORIGIN") || "https://jobs-grid.co.ke",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const required = (name: string) => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
};

function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new Error("Enter a valid email address.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email;
}

function normalizePhone(value: unknown): string {
  if (typeof value !== "string") throw new Error("Enter a valid Kenyan M-Pesa phone number.");
  let phone = value.replace(/[\s()-]/g, "");
  if (phone.startsWith("0")) phone = "+254" + phone.slice(1);
  if (phone.startsWith("254")) phone = "+" + phone;
  if (!/^\+254[17][0-9]{8}$/.test(phone)) {
    throw new Error("Enter a valid Kenyan mobile number, for example 07XXXXXXXX.");
  }
  return phone;
}

const baseUrl = () => {
  if (required("MPESA_ENVIRONMENT") !== "production") {
    throw new Error("Job-Grid payments are configured for the live Daraja API only.");
  }
  return "https://api.safaricom.co.ke";
};

async function accessToken(): Promise<string> {
  const key = required("MPESA_CONSUMER_KEY");
  const secret = required("MPESA_CONSUMER_SECRET");
  const credentials = btoa(`${key}:${secret}`);
  const response = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${credentials}` },
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== "string") {
    throw new Error("Daraja authentication failed.");
  }
  return result.access_token;
}

function timestamp(): string {
  // Daraja STK Push timestamps use East Africa Time (UTC+03:00).
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return value("year") + value("month") + value("day")
    + value("hour") + value("minute") + value("second");
}

async function queryStkStatus(token: string, checkoutRequestId: string) {
  const shortcode = required("MPESA_SHORTCODE");
  const passkey = required("MPESA_PASSKEY");
  const time = timestamp();
  const password = btoa(`${shortcode}${passkey}${time}`);
  const response = await fetch(`${baseUrl()}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: time,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error("Daraja payment verification is temporarily unavailable.");
  return result;
}

const admin = () => createClient(required("SUPABASE_URL"), required("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });

  try {
    const body = await request.json();
    const db = admin();

    if (body?.Body?.stkCallback) {
      const callback = body?.Body?.stkCallback;
      if (!callback || typeof callback.CheckoutRequestID !== "string") {
        return json(400, { error: "Invalid Daraja callback." });
      }

      const { data: payment, error } = await db.from("applicant_fee_payments")
        .select("id,normalized_email,phone_e164,amount_kes,status,checkout_request_id")
        .eq("checkout_request_id", callback.CheckoutRequestID)
        .maybeSingle();
      if (error || !payment) return json(200, { ResultCode: 0, ResultDesc: "Callback received." });

      const resultCode = String(callback.ResultCode);
      await db.from("applicant_fee_payments").update({
        status: resultCode === "0" ? "callback_received" : "failed",
        result_code: resultCode,
        result_description: String(callback.ResultDesc || "").slice(0, 500),
        callback_received_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", payment.id).eq("status", "initiated");

      if (resultCode !== "0") return json(200, { ResultCode: 0, ResultDesc: "Callback received." });

      const metadata = callback.CallbackMetadata?.Item || [];
      const amount = metadata.find((item: any) => item.Name === "Amount")?.Value;
      const receipt = metadata.find((item: any) => item.Name === "MpesaReceiptNumber")?.Value;
      const phone = metadata.find((item: any) => item.Name === "PhoneNumber")?.Value;
      const expectedPhone = Number(payment.phone_e164.replace("+", ""));
      if (Number(amount) !== 3500 || String(phone) !== String(expectedPhone) || typeof receipt !== "string") {
        await db.from("applicant_fee_payments").update({
          status: "failed", result_description: "Callback metadata did not match the payment intent.",
          updated_at: new Date().toISOString(),
        }).eq("id", payment.id);
        return json(200, { ResultCode: 0, ResultDesc: "Callback received." });
      }

      // Store callback receipt as a candidate reference, not proof of payment.
      await db.from("applicant_fee_payments").update({
        mpesa_receipt_number: receipt,
        status: "callback_received",
        updated_at: new Date().toISOString(),
      }).eq("id", payment.id);

      // A callback is not treated as proof by itself. Confirm the checkout with Daraja STK Query.
      let verified: any;
      try {
        const token = await accessToken();
        verified = await queryStkStatus(token, payment.checkout_request_id);
      } catch {
        return json(200, { ResultCode: 0, ResultDesc: "Payment verification is pending." });
      }
      if (String(verified.ResultCode) !== "0") {
        return json(200, { ResultCode: 0, ResultDesc: "Payment verification is pending." });
      }

      const { error: settleError } = await db.rpc("settle_applicant_fee_payment", {
        p_payment_id: payment.id,
        p_checkout_request_id: payment.checkout_request_id,
        p_mpesa_receipt_number: receipt,
        p_normalized_email: payment.normalized_email,
        p_phone_e164: payment.phone_e164,
        p_amount_kes: 3500,
      });
      if (settleError) return json(200, { ResultCode: 0, ResultDesc: "Payment verification is pending." });
      return json(200, { ResultCode: 0, ResultDesc: "Payment verified." });
    }

    if (body.action !== "initiate" && body.action !== "status") return json(400, { error: "Unsupported payment action." });
    const email = normalizeEmail(body.email);
    const phone = normalizePhone(body.phone);

    const { data: entitlementStatus, error: statusError } = await db.from("applicant_fee_entitlements")
      .select("id,phone_e164,granted_at")
      .eq("normalized_email", email)
      .maybeSingle();
    if (statusError) throw new Error("Payment status could not be checked.");
    if (entitlementStatus) {
      if (entitlementStatus.phone_e164 !== phone) {
        return json(409, { error: "This email is already linked to a different M-Pesa number. Contact Job-Grid support to verify your identity." });
      }
      return json(200, { ok: true, fee_paid: true, message: "Your Job-Grid applicant fee is already paid." });
    }
    if (body.action === "status") {
      const { data: latest } = await db.from("applicant_fee_payments")
        .select("id,status,checkout_request_id,mpesa_receipt_number")
        .eq("normalized_email", email).eq("phone_e164", phone)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();

      // Retry server-side verification when the callback arrived before Daraja's query endpoint was ready.
      if (latest?.status === "callback_received" && latest.checkout_request_id && latest.mpesa_receipt_number) {
        try {
          const token = await accessToken();
          const verified = await queryStkStatus(token, latest.checkout_request_id);
          if (String(verified.ResultCode) === "0") {
            await db.rpc("settle_applicant_fee_payment", {
              p_payment_id: latest.id,
              p_checkout_request_id: latest.checkout_request_id,
              p_mpesa_receipt_number: latest.mpesa_receipt_number,
              p_normalized_email: email,
              p_phone_e164: phone,
              p_amount_kes: 3500,
            });
          }
        } catch {
          // Keep the payment pending; never infer success from a browser callback or timeout.
        }
      }

      const { data: refreshed } = await db.from("applicant_fee_entitlements")
        .select("id").eq("normalized_email", email).eq("phone_e164", phone).maybeSingle();
      if (refreshed) return json(200, { ok: true, fee_paid: true, message: "Your Job-Grid applicant fee is already paid." });
      return json(200, { ok: true, fee_paid: false, status: latest?.status || "unpaid" });
    }

    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return json(422, { error: "Invalid payment request. Refresh and try again." });
    }

    const { data: existing, error: existingError } = await db.from("applicant_fee_payments")
      .select("id,status,checkout_request_id,normalized_email,phone_e164")
      .eq("idempotency_key", idempotencyKey).maybeSingle();
    if (existingError) throw new Error("Payment request could not be checked. Please retry.");
    if (existing) {
      // An idempotency key is permanently bound to the original applicant and phone.
      // Never reuse a checkout request for a different identity submitted from the same browser.
      if (existing.normalized_email !== email || existing.phone_e164 !== phone) {
        return json(409, { error: "This payment request belongs to different applicant details. Refresh the form and start a new payment request." });
      }
      if (existing.checkout_request_id) {
        return json(200, { ok: true, status: existing.status, checkout_request_id: existing.checkout_request_id });
      }
      return json(409, { error: "This payment request is still being prepared. Wait briefly and check payment status before retrying." });
    }

    const { count: recentAttempts, error: rateError } = await db.from("applicant_fee_payments")
      .select("id", { count: "exact", head: true })
      .eq("phone_e164", phone)
      .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
    if (rateError) throw new Error("Payment service is temporarily unavailable.");
    if ((recentAttempts ?? 0) >= 3) {
      return json(429, { error: "Too many M-Pesa payment prompts were requested for this number. Wait before trying again." });
    }

    // Complete all local configuration checks and OAuth before reserving an open payment.
    // These failures are known to occur before an STK request can reach Daraja, so they
    // must not leave an initiated ledger row that blocks the applicant from retrying.
    const token = await accessToken();
    const shortcode = required("MPESA_SHORTCODE");
    const passkey = required("MPESA_PASSKEY");
    const callbackUrl = required("MPESA_CALLBACK_URL");
    const time = timestamp();
    const password = btoa(`${shortcode}${passkey}${time}`);

    const { data: payment, error: insertError } = await db.from("applicant_fee_payments")
      .insert({ idempotency_key: idempotencyKey, normalized_email: email, phone_e164: phone, amount_kes: 3500 })
      .select("id").single();
    if (insertError || !payment) throw new Error("Could not create a secure payment request.");

    // Once this outbound request begins, a transport failure is ambiguous: Daraja may
    // have created the prompt. Leave the row initiated and block duplicate prompts until
    // reconciliation; never mark an uncertain request failed or automatically resend it.
    const response = await fetch(`${baseUrl()}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: time,
        TransactionType: Deno.env.get("MPESA_TRANSACTION_TYPE") || "CustomerPayBillOnline",
        Amount: 3500,
        PartyA: Number(phone.replace("+", "")),
        PartyB: shortcode,
        PhoneNumber: Number(phone.replace("+", "")),
        CallBackURL: callbackUrl,
        AccountReference: "JOBGRID-FEE",
        TransactionDesc: "Job-Grid applicant registration fee",
      }),
    });
    const result = await response.json();
    if (!response.ok || result.ResponseCode !== "0" || typeof result.CheckoutRequestID !== "string") {
      await db.from("applicant_fee_payments").update({
        status: "failed", result_description: "Daraja could not initiate the payment.", updated_at: new Date().toISOString(),
      }).eq("id", payment.id);
      throw new Error("M-Pesa could not start the payment. Please try again.");
    }

    const { error: updateError } = await db.from("applicant_fee_payments").update({
      merchant_request_id: result.MerchantRequestID,
      checkout_request_id: result.CheckoutRequestID,
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id);
    if (updateError) throw new Error("Payment request was started but could not be saved. Contact support before retrying.");

    return json(200, {
      ok: true, fee_paid: false, status: "initiated",
      checkout_request_id: result.CheckoutRequestID,
      customer_message: result.CustomerMessage || "Check your phone and enter your M-Pesa PIN to pay KSh 3,500.",
    });
  } catch (error) {
    return json(400, { error: error instanceof Error ? error.message : "Payment request could not be processed." });
  }
});
