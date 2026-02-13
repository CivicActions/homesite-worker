import { EmailMessage } from "cloudflare:email";

/*
 * Validate allowed origins
 */

function isAllowedOrigin(origin) {
  if (!origin) return false;

  try {
	const url = new URL(origin);

	if (url.protocol !== "https:") return false;

	if (url.origin === "https://civicactions.com") {
	  return true;
	}

	const firebasePreviewPattern =
	  /^ca-it-prod-home-5918--pr\d+-[a-z0-9-]+\.web\.app$/i;

	if (
	  firebasePreviewPattern.test(url.hostname) &&
	  url.origin === `https://${url.hostname}`
	) {
	  return true;
	}

	return false;
  } catch {
	return false;
  }
}

/*
 * Turnstile verify
 */

async function verifyTurnstileToken(secret, token) {
  const verifyResponse = await fetch(
	"https://challenges.cloudflare.com/turnstile/v0/siteverify",
	{
	  method: "POST",
	  headers: {
		"Content-Type": "application/x-www-form-urlencoded",
	  },
	  body: new URLSearchParams({
		secret,
		response: token,
	  }),
	}
  );

  const verifyResult = await verifyResponse.json();
  console.log("Turnstile verification result:", verifyResult);

  return verifyResult.success;
}

export default {
  async fetch(request, env) {

	const url = new URL(request.url);
	const origin = request.headers.get("Origin");

	console.log("Incoming request:", {
	  method: request.method,
	  path: url.pathname,
	  origin
	});

	/*
	 * CORS preflight
	 */

	if (request.method === "OPTIONS") {

	  const headers = new Headers();

	  headers.set(
		"Access-Control-Allow-Origin",
		isAllowedOrigin(origin) ? origin : ""
	  );

	  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
	  headers.set("Access-Control-Allow-Headers", "Content-Type");

	  return new Response(null, { status: 204, headers });
	}

	/*
	 * Contact POST
	 */

	if (request.method === "POST" && url.pathname === "/api/contact") {

	  if (!isAllowedOrigin(origin)) {
		console.warn("Blocked origin:", origin);
		return new Response("Origin not allowed", { status: 403 });
	  }

	  try {

		const payload = await request.json();
		console.log("Payload received:", payload);

		const {
		  name,
		  email,
		  company,
		  message,
		  "cf-turnstile-response": turnstileResponse,
		} = payload;

		if (!name || !email || !message || !turnstileResponse) {
		  console.error("Missing required fields");
		  return new Response("Missing required fields", { status: 400 });
		}

		/*
		 * Verify Turnstile
		 */

		const turnstileSuccess = await verifyTurnstileToken(
		  env.CLOUDFLARE_TURNSTILE_SECRET_KEY,
		  turnstileResponse
		);

		console.log("Turnstile success:", turnstileSuccess);

		if (!turnstileSuccess) {
		  console.warn("Turnstile failed");
		  return new Response("Invalid Turnstile token", { status: 403 });
		}

		/*
		 * Build email
		 */

		const ip = request.headers.get("cf-connecting-ip");

		const messageContent = `Name: ${name}
Email: ${email}
Company: ${company}
Message: ${message}
IP: ${ip}`;

		const rawEmail = `Subject: Homesite Contact Form Submission from ${name}
From: CivicActions.com <${env.FROM_EMAIL}>
To: ${env.DESTINATION_EMAIL}
Content-Type: text/plain; charset=utf-8

${messageContent}`;

		console.log("Email prepared. Attempting send...");
		console.log("FROM:", env.FROM_EMAIL);
		console.log("TO:", env.DESTINATION_EMAIL);

		const emailMessage = new EmailMessage(
		  env.FROM_EMAIL,
		  env.DESTINATION_EMAIL,
		  rawEmail
		);

		await env.SEB.send(emailMessage);

		console.log("EMAIL SEND SUCCESS");

		const headers = new Headers();
		headers.set("Access-Control-Allow-Origin", origin);

		return new Response("Form submission successful", {
		  status: 200,
		  headers
		});

	  } catch (error) {

		console.error("EMAIL SEND FAILED");
		console.error(error);

		return new Response(error.message, { status: 500 });
	  }
	}

	return new Response("Not Found", { status: 404 });
  },
};
