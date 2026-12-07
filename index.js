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
