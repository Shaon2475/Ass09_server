# MentorLagbe (Server)

**Purpose:** Express + MongoDB API for the MentorLagbe tuition platform (BetterAuth, JWT role middlewares, Stripe subscriptions, ImgBB uploads).

- **Live API:** https://YOUR-SERVER-URL
- **Client repo / live site:** https://YOUR-CLIENT-URL
- **Admin:** admin@mentorlagbe.com / Admin@123

## Key features
- BetterAuth with the MongoDB adapter (email/password + optional Google), roles `student | tutor | admin`, default plan `free`
- JWT with `verifyToken`, `verifyStudent`, `verifyTutor`, `verifyAdmin` middlewares
- Server-side search, filter and pagination (`.skip()` / `.limit()`)
- Tutor CRUD with the free-plan limit (2 posts) and Free student bookmark limit (5), admin approval flow, duplicate-safe applications, Pro priority booking and verified badge
- Stripe monthly subscriptions: checkout, webhook (`checkout.session.completed`, `invoice.paid`, `customer.subscription.deleted`), customer portal
- ImgBB upload endpoint (key stays in `.env`), bookmarks, reviews, seed script
- Exactly 4 collections of our own: `users`, `tuitions`, `applications`, `payments` (BetterAuth adds its own `session` and `account` collections)

## Run locally
```
npm install
cp .env.example .env     # fill in all values
npm run seed             # admin, tutors, student, 12 tuitions, applications
npm run dev
```
Stripe webhook (local): `stripe listen --forward-to localhost:5000/api/stripe/webhook`
Also enable the **Customer Portal** in Stripe Dashboard > Settings > Billing so "Manage subscription" works.
In production, add the webhook endpoint `https://YOUR-SERVER-URL/api/stripe/webhook` in Stripe.

Google login (optional): add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and set the redirect URI to `https://YOUR-CLIENT-URL/api/auth/callback/google`. Google users start as students.

## Deploy (Vercel)
`vercel.json` is included. Import the server repo in Vercel (Framework: Other), add every variable from `.env.example`
(`CLIENT_URL` = your client live URL, no trailing slash), allow `0.0.0.0/0` in MongoDB Atlas Network Access,
then add the Stripe webhook `https://YOUR-SERVER-URL/api/stripe/webhook`. Run `npm run seed` once from your computer.

## npm packages
express, cors, dotenv, mongodb, better-auth, jsonwebtoken, stripe
