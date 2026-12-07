import "dotenv/config";
import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { db } from "./db.js";
const app = express();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const CLIENT = process.env.CLIENT_URL;
const PRICES = { tutor: 15, student: 10 };
const users = db.collection("users");
const tuitions = db.collection("tuitions");
const applications = db.collection("applications");
const payments = db.collection("payments");
const oid = (id) => new ObjectId(id);
const bad = (res, message) => res.status(400).send({ message });
const MODES = ["Online", "Offline"];
const FREE_TUITION_LIMIT = 2;
const FREE_BOOKMARK_LIMIT = 5;
// returns an error message, or null when the tuition body is valid
const checkTuition = (b) => {
  const f = fields(b);
  if (!f.title?.trim() || !f.subject || !f.classLevel || !f.location?.trim() || !f.description?.trim()) return "Please fill in all required fields";
  if (!MODES.includes(f.mode)) return "Mode must be Online or Offline";
  if (!(f.monthlyFee > 0)) return "Monthly fee must be greater than 0";
  if (!(f.daysPerWeek >= 1 && f.daysPerWeek <= 7)) return "Days per week must be between 1 and 7";
  if (!f.bannerImage) return "Banner image is required";
  return null;
};
app.use(cors({ origin: CLIENT, credentials: true }));
app.all("/api/auth/*splat", toNodeHandler(auth)); // BetterAuth (must be before express.json)

// ---------- Stripe: save payment + make user Pro (used by webhook AND verify) ----------
async function fulfill(s) {
  if (s.payment_status !== "paid") return null;
  const old = await payments.findOne({ stripeSessionId: s.id });
  if (old) return old; // already saved
  const user = await users.findOne({ email: s.metadata.email });
  const doc = {
    userEmail: user.email, userName: user.name, userRole: user.role,
    planName: `Pro ${user.role}`, amount: s.amount_total / 100, currency: s.currency,
    transactionId: s.payment_intent || s.invoice, stripeSessionId: s.id, paymentStatus: "paid", paidAt: new Date(),
  };
  await payments.insertOne(doc);
  await users.updateOne({ _id: user._id }, { $set: { plan: "pro", stripeCustomerId: s.customer, stripeSubscriptionId: s.subscription } });
  await tuitions.updateMany({ tutorEmail: user.email }, { $set: { tutorVerified: true } }); // Pro tutor verified badge
  return doc;
}
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  try {
    const event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
    const o = event.data.object;
    if (event.type === "checkout.session.completed") await fulfill(o);
    // monthly renewal: save a new payment record
    if (event.type === "invoice.paid" && o.billing_reason === "subscription_cycle") {
      const user = await users.findOne({ email: o.customer_email });
      if (user && !(await payments.findOne({ stripeSessionId: o.id })))
        await payments.insertOne({ userEmail: user.email, userName: user.name, userRole: user.role, planName: `Pro ${user.role}`, amount: o.amount_paid / 100, currency: o.currency, transactionId: o.id, stripeSessionId: o.id, paymentStatus: "paid", paidAt: new Date() });
    }
    // subscription cancelled or unpaid: back to free plan
    if (event.type === "customer.subscription.deleted") {
      const u = await users.findOneAndUpdate({ stripeSubscriptionId: o.id }, { $set: { plan: "free" } });
      if (u) await tuitions.updateMany({ tutorEmail: u.email }, { $set: { tutorVerified: false } });
    }
    res.send({ received: true });
  } catch (e) {
    res.status(400).send(e.message);
  }
});

app.use(express.json({ limit: "10mb" }));
// ---------- JWT + role middlewares ----------
app.post("/api/jwt", async (req, res) => {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) return res.status(401).send({ message: "Not logged in" });
  res.send({ token: jwt.sign({ email: session.user.email }, process.env.JWT_SECRET, { expiresIn: "7d" }) });
});
const verifyToken = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    const { email } = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await users.findOne({ email }); // role is always read fresh from DB
    if (!req.user) throw new Error("no user");
    next();
  } catch {
    res.status(401).send({ message: "Unauthorized" });
  }
};
const roleGuard = (role) => (req, res, next) =>
  req.user.role === role ? next() : res.status(403).send({ message: `Only ${role}s can do this` });
const verifyStudent = roleGuard("student");
const verifyTutor = roleGuard("tutor");
const verifyAdmin = roleGuard("admin");
app.get("/", (req, res) => res.send("MentorLagbe API is running"));
// ---------- Public tuitions (server-side search, filter, pagination) ----------
app.get("/api/tuitions", async (req, res) => {
  const { search = "", subject, classLevel, mode, page = 1, limit = 9 } = req.query;
  const q = { approvalStatus: "approved", isActive: true };
  if (search) {
    const r = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    q.$or = [{ title: r }, { subject: r }];
  }
  if (subject) q.subject = subject;
  if (classLevel) q.classLevel = classLevel;
  if (mode) q.mode = mode;
  const lim = Math.min(Number(limit) || 9, 50);
  const skip = (Math.max(Number(page), 1) - 1) * lim;
  const [items, total] = await Promise.all([
    tuitions.find(q).sort({ createdAt: -1 }).skip(skip).limit(lim).toArray(),
    tuitions.countDocuments(q),
  ]);
  res.send({ items, total, pages: Math.ceil(total / lim) });
});
app.get("/api/tuitions/:id", async (req, res) => {
  const tuition = await tuitions.findOne({ _id: oid(req.params.id), approvalStatus: "approved" });
  if (!tuition) return res.status(404).send({ message: "Tuition not found" });
  const tutor = await users.findOne({ email: tuition.tutorEmail }, { projection: { name: 1, image: 1, bio: 1, plan: 1, email: 1 } });
  res.send({ tuition, tutor });
});
// latest real student reviews for the home page
app.get("/api/reviews/latest", async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 6, 20);
  res.send(await tuitions.aggregate([
    { $match: { approvalStatus: "approved", reviews: { $exists: true, $ne: [] } } },
    { $unwind: "$reviews" },
    { $sort: { "reviews.createdAt": -1 } },
    { $limit: limit },
    { $project: { _id: 0, tuitionId: { $toString: "$_id" }, tuitionTitle: "$title", name: "$reviews.studentName", rating: "$reviews.rating", feedback: "$reviews.feedback", createdAt: "$reviews.createdAt" } },
  ]).toArray());
});
// ---------- Tutor ----------
const fields = (b) => ({
  title: b.title, subject: b.subject, classLevel: b.classLevel, mode: b.mode, location: b.location,
  monthlyFee: Number(b.monthlyFee), daysPerWeek: Number(b.daysPerWeek),
  bannerImage: b.bannerImage, description: b.description,
});
app.post("/api/tuitions", verifyToken, verifyTutor, async (req, res) => {
  const err = checkTuition(req.body);
  if (err) return bad(res, err);
  const count = await tuitions.countDocuments({ tutorEmail: req.user.email });
  if (req.user.plan !== "pro" && count >= FREE_TUITION_LIMIT)
    return res.status(403).send({ message: "Free plan allows only 2 tuitions. Upgrade to Pro for unlimited posts." });
  const doc = { ...fields(req.body), tutorName: req.user.name, tutorEmail: req.user.email, approvalStatus: "pending", isActive: true, tutorVerified: req.user.plan === "pro", createdAt: new Date() };
  res.send(await tuitions.insertOne(doc));
});
app.get("/api/tutor/tuitions", verifyToken, verifyTutor, async (req, res) =>
  res.send(await tuitions.find({ tutorEmail: req.user.email }).sort({ createdAt: -1 }).toArray()));

app.put("/api/tuitions/:id", verifyToken, verifyTutor, async (req, res) => {
  const err = checkTuition(req.body);
  if (err) return bad(res, err);
  res.send(await tuitions.updateOne({ _id: oid(req.params.id), tutorEmail: req.user.email }, { $set: fields(req.body) }));
});
app.delete("/api/tuitions/:id", verifyToken, verifyTutor, async (req, res) =>
  res.send(await tuitions.deleteOne({ _id: oid(req.params.id), tutorEmail: req.user.email })));

app.patch("/api/tuitions/:id/toggle", verifyToken, verifyTutor, async (req, res) =>
  res.send(await tuitions.updateOne({ _id: oid(req.params.id), tutorEmail: req.user.email }, [{ $set: { isActive: { $not: "$isActive" } } }])));

app.get("/api/tutor/applicants", verifyToken, verifyTutor, async (req, res) =>
  res.send(await applications.find({ tutorEmail: req.user.email }).sort({ priority: -1, appliedAt: -1 }).toArray()));

app.patch("/api/applications/:id/status", verifyToken, verifyTutor, async (req, res) => {
  const { status } = req.body;
  if (!["accepted", "rejected"].includes(status)) return res.status(400).send({ message: "Invalid status" });
  res.send(await applications.updateOne({ _id: oid(req.params.id), tutorEmail: req.user.email }, { $set: { status } }));
});
app.get("/api/tutor/stats", verifyToken, verifyTutor, async (req, res) => {
  const tutorEmail = req.user.email;
  const [total, active, applicants] = await Promise.all([
    tuitions.countDocuments({ tutorEmail }),
    tuitions.countDocuments({ tutorEmail, approvalStatus: "approved", isActive: true }),
    applications.countDocuments({ tutorEmail }),
  ]);
  res.send({ total, active, applicants, plan: req.user.plan });
});
// ---------- Student ----------
app.post("/api/applications", verifyToken, verifyStudent, async (req, res) => {
  const { tuitionId, studentPhone, preferredSchedule, studentNote } = req.body;
  if (!studentPhone?.trim() || !preferredSchedule?.trim() || !studentNote?.trim()) return bad(res, "Phone, preferred schedule and note are required");
  const t = await tuitions.findOne({ _id: oid(tuitionId), approvalStatus: "approved", isActive: true });
  if (!t) return res.status(404).send({ message: "Tuition is not available" });
  const dup = await applications.findOne({ tuitionId, studentEmail: req.user.email });
  if (dup) return res.status(409).send({ message: "You have already applied for this tuition" });
  res.send(await applications.insertOne({
    tuitionId, tuitionTitle: t.title, subject: t.subject, monthlyFee: t.monthlyFee,
    tutorName: t.tutorName, tutorEmail: t.tutorEmail,
    studentName: req.user.name, studentEmail: req.user.email,
    studentPhone, preferredSchedule, studentNote, priority: req.user.plan === "pro", status: "pending", appliedAt: new Date(), // Pro students = priority booking
  }));
});
app.get("/api/student/applications", verifyToken, verifyStudent, async (req, res) =>
  res.send(await applications.find({ studentEmail: req.user.email }).sort({ appliedAt: -1 }).toArray()));

app.delete("/api/applications/:id", verifyToken, verifyStudent, async (req, res) => {
  const r = await applications.deleteOne({ _id: oid(req.params.id), studentEmail: req.user.email, status: "pending" });
  if (!r.deletedCount) return res.status(400).send({ message: "Only pending applications can be cancelled" });
  res.send(r);
});
app.get("/api/student/stats", verifyToken, verifyStudent, async (req, res) => {
  const studentEmail = req.user.email;
  const [total, accepted, pending] = await Promise.all([
    applications.countDocuments({ studentEmail }),
    applications.countDocuments({ studentEmail, status: "accepted" }),
    applications.countDocuments({ studentEmail, status: "pending" }),
  ]);
  res.send({ total, accepted, pending, plan: req.user.plan });
});
// ---------- Admin ----------
app.get("/api/admin/stats", verifyToken, verifyAdmin, async (req, res) => {
  const [totalUsers, tutors, pending, approved, rev] = await Promise.all([
    users.countDocuments(), users.countDocuments({ role: "tutor" }),
    tuitions.countDocuments({ approvalStatus: "pending" }), tuitions.countDocuments({ approvalStatus: "approved" }),
    payments.aggregate([{ $group: { _id: null, sum: { $sum: "$amount" } } }]).toArray(),
  ]);
  res.send({ totalUsers, tutors, pending, approved, revenue: rev[0]?.sum || 0 });
});
app.get("/api/admin/users", verifyToken, verifyAdmin, async (req, res) =>
  res.send(await users.find().sort({ createdAt: -1 }).toArray()));
app.patch("/api/admin/users/:id/role", verifyToken, verifyAdmin, async (req, res) => {
  const { role } = req.body;
  if (!["student", "tutor", "admin"].includes(role)) return res.status(400).send({ message: "Invalid role" });
  if (req.params.id === req.user._id.toString()) return res.status(400).send({ message: "You cannot change your own role" });
  res.send(await users.updateOne({ _id: oid(req.params.id) }, { $set: { role } }));
});
app.get("/api/admin/tuitions", verifyToken, verifyAdmin, async (req, res) =>
  res.send(await tuitions.find().sort({ createdAt: -1 }).toArray()));
app.patch("/api/admin/tuitions/:id/approval", verifyToken, verifyAdmin, async (req, res) => {
  const { approvalStatus } = req.body;
  if (!["approved", "rejected"].includes(approvalStatus)) return res.status(400).send({ message: "Invalid status" });
  res.send(await tuitions.updateOne({ _id: oid(req.params.id) }, { $set: { approvalStatus } }));
});
app.get("/api/admin/transactions", verifyToken, verifyAdmin, async (req, res) =>
  res.send(await payments.find().sort({ paidAt: -1 }).toArray()));

// ---------- First-time role choice (Google sign-in) ----------
app.post("/api/choose-role", verifyToken, async (req, res) => {
  const { role } = req.body;
  if (req.user.roleSet !== false) return bad(res, "Your role is already set");
  if (!["student", "tutor"].includes(role)) return bad(res, "Role must be student or tutor");
  await users.updateOne({ _id: req.user._id }, { $set: { role, roleSet: true } });
  res.send({ role });
});
// ---------- Profile (all roles) ----------
app.patch("/api/profile", verifyToken, async (req, res) => {
  const { name, phone, bio, image } = req.body;
  if (!name?.trim()) return bad(res, "Name is required");
  res.send(await users.updateOne({ _id: req.user._id }, { $set: { name, phone, bio, image } }));
});
// ---------- Stripe checkout ----------
app.post("/api/checkout", verifyToken, async (req, res) => {
  const { role, plan, email } = req.user;
  if (role === "admin") return res.status(400).send({ message: "Admins do not need a plan" });
  if (plan === "pro") return res.status(400).send({ message: "You are already on the Pro plan" });
  const session = await stripe.checkout.sessions.create({
    mode: "subscription", customer_email: email, metadata: { email },
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: PRICES[role] * 100, recurring: { interval: "month" }, product_data: { name: `MentorLagbe Pro ${role} Plan` } } }],
    success_url: `${CLIENT}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${CLIENT}/payment/cancel`,
  });
  res.send({ url: session.url });
});
app.get("/api/payments/verify", verifyToken, async (req, res) => {
  const s = await stripe.checkout.sessions.retrieve(req.query.session_id);
  if (s.metadata.email !== req.user.email) return res.status(403).send({ message: "Forbidden" });
  res.send({ paid: !!(await fulfill(s)) });
});
// ---------- ImgBB upload (the API key stays on the server) ----------
app.post("/api/upload", verifyToken, async (req, res) => {
  if (!req.body.image) return res.status(400).send({ message: "No image provided" });
  const fd = new FormData();
  fd.append("image", req.body.image); // base64 string
  const r = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, { method: "POST", body: fd });
  const j = await r.json();
  if (!j.success) return res.status(400).send({ message: "Image upload failed" });
  res.send({ url: j.data.display_url });
});
// ---------- Stripe customer portal (manage / cancel subscription) ----------
app.post("/api/billing-portal", verifyToken, async (req, res) => {
  if (!req.user.stripeCustomerId) return res.status(400).send({ message: "No active Stripe subscription found" });
  const p = await stripe.billingPortal.sessions.create({ customer: req.user.stripeCustomerId, return_url: `${CLIENT}/pricing` });
  res.send({ url: p.url });
});
// ---------- Bookmarks (saved ids live on the user document) ----------
app.post("/api/bookmarks/:id", verifyToken, verifyStudent, async (req, res) => {
  const list = req.user.bookmarks || [];
  const saved = list.includes(req.params.id);
  if (!saved && req.user.plan !== "pro" && list.length >= FREE_BOOKMARK_LIMIT)
    return res.status(403).send({ message: `Free plan allows only ${FREE_BOOKMARK_LIMIT} saved tuitions. Upgrade to Pro for unlimited bookmarks.` });
  await users.updateOne({ _id: req.user._id }, saved ? { $pull: { bookmarks: req.params.id } } : { $addToSet: { bookmarks: req.params.id } });
  res.send({ saved: !saved });
});
app.get("/api/student/bookmarks", verifyToken, verifyStudent, async (req, res) =>
  res.send(await tuitions.find({ _id: { $in: (req.user.bookmarks || []).map(oid) } }).toArray()));
// ---------- Reviews (only students with an accepted application) ----------
app.post("/api/tuitions/:id/reviews", verifyToken, verifyStudent, async (req, res) => {
  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return bad(res, "Rating must be 1 to 5");
  const feedback = req.body.feedback?.trim();
  if (!feedback) return bad(res, "Please write your feedback");
  const ok = await applications.findOne({ tuitionId: req.params.id, studentEmail: req.user.email, status: "accepted" });
  if (!ok) return res.status(403).send({ message: "Only accepted students can review this tuition" });
  const review = { studentEmail: req.user.email, studentName: req.user.name, rating, feedback: feedback.slice(0, 500), createdAt: new Date() };
  await tuitions.updateOne({ _id: oid(req.params.id) }, { $pull: { reviews: { studentEmail: req.user.email } } }); // one review per student
  res.send(await tuitions.updateOne({ _id: oid(req.params.id) }, { $push: { reviews: review } }));
});
app.use("/api", (req, res) => res.status(404).send({ message: "API route not found" }));
app.use((err, req, res, next) => {
  if (err.name === "BSONError") return res.status(400).send({ message: "Invalid id" });
  res.status(500).send({ message: err.message });
});
// Vercel runs this file as a serverless function (no listen). Locally / Render / Railway it starts a normal server.
if (!process.env.VERCEL) app.listen(process.env.PORT || 5000, () => console.log("MentorLagbe server running"));
export default app;
