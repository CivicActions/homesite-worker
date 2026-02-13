import { EmailMessage } from "cloudflare:email";

/*
 * Validate allowed origins:
 *  - https://civicactions.com
 *  - Firebase preview URLs matching:
 *      ca-it-prod-home-5918--pr###-*.web.app
 */

function isAllowedOrigin(origin) {
  if (!origin) return false;

  try {
	const url = new URL(origin);

	// Must be HTTPS
	if (url.protocol !== "https:") return false;

	// Production domain
	if (url.origin === "https://civicactions.com") {
	  return true;
	}

	// Firebase preview deployments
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
 * Verify Cloudflare Turnstile token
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

/*
 * Worker entry
 */

export default {
  async fetch(request, env) {
	const url = new URL(request.url);
	const origin = request.headers.get("Origin");

	console.log(`Received request from origin: ${origin}`);

	/*
	 * Handle CORS preflight
	 */

	if (request.method === "OPTIONS") {
	  const responseHeaders = new Headers();

	  responseHeaders.set(
		"Access-Control-Allow-Origin",
		isAllowedOrigin(origin) ? origin : ""
	  );

	  responseHeaders.set(
		"Access-Control-Allow-Methods",
		"POST, OPTIONS"
	  );

	  responseHeaders.set(
		"Access-Control-Allow-Headers",
		"Content-Type"
	  );

	  return new Response(null, {
		headers: responseHeaders,
		status: 204,
	  });
	}

	/*
	 * Handle contact form POST
	 */

	if (request.method === "POST" && url.pathname === "/api/contact") {

	  if (!isAllowedOrigin(origin)) {
		console.warn(`Origin not allowed: ${origin}`);
		return new Response("Origin not allowed", { status: 403 });
	  }

	  try {

		const {
		  name,
		  email,
		  company,
		  message,
		  "cf-turnstile-response": turnstileResponse,
		} = await request.json();

		if (!name || !email || !company || !message || !turnstileResponse) {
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

		if (!turnstileSuccess) {
		  console.warn("Invalid Turnstile token");
		  return new Response("Invalid Turnstile token", { status: 403 });
		}

		/*
		 * Cloudflare geo metadata
		 */

		const ip = request.headers.get("cf-connecting-ip");
		const country = request.cf?.country || "N/A";
		const region = request.cf?.region || "N/A";
		const city = request.cf?.city || "N/A";
		const timezone = request.cf?.timezone || "N/A";

		/*
		 * Email body
		 */

		const messageContent = `Name: ${name}
Email: ${email}
Company: ${company}
Message: ${message}

IP Address: ${ip}
Country: ${country}
Region: ${region}
City: ${city}
Timezone: ${timezone}`;

		/*
		 * REQUIRED RFC822 headers
		 */

		const messageId = `<${crypto.randomUUID()}@civicactions.com>`;
		const date = new Date().toUTCString();

		const rawEmail = `Message-ID: ${messageId}
Date: ${date}
Subject: Homesite Contact Form Submission from ${name}
From: CivicActions.com <${env.FROM_EMAIL}>
To: ${env.DESTINATION_EMAIL}
Content-Type: text/plain; charset=utf-8

${messageContent}`;

		const emailMessage = new EmailMessage(
		  env.FROM_EMAIL,
		  env.DESTINATION_EMAIL,
		  rawEmail
		);

		await env.SEB.send(emailMessage);

		const responseHeaders = new Headers();
		responseHeaders.set(
		  "Access-Control-Allow-Origin",
		  origin
		);

		return new Response("Form submission successful", {
		  headers: responseHeaders,
		  status: 200,
		});

	  } catch (error) {

		console.error(`Error occurred: ${error.message}`);
		console.error(error.stack);

		return new Response(`Error: ${error.message}`, {
		  status: 500,
		});
	  }
	}

	return new Response("Not Found", { status: 404 });
  },
};
