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
