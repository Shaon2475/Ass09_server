import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { db } from "./db.js";

export const auth = betterAuth({
  database: mongodbAdapter(db),
  baseURL: process.env.CLIENT_URL, 
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [process.env.CLIENT_URL],
  emailAndPassword: { enabled: true, minPasswordLength: 6 },
  
  user: {
    modelName: "users",
    additionalFields: {
      role: { type: "string", defaultValue: "student" },
      plan: { type: "string", defaultValue: "free", input: false },
      phone: { type: "string", required: false },
      bio: { type: "string", required: false },
     
      roleSet: { type: "boolean", defaultValue: true, input: false },
    },
  },
  
  databaseHooks: {
    user: {
      create: {
        before: async (user) => ({
          data: {
            ...user,
            role: ["student", "tutor"].includes(user.role) ? user.role : "student",
            plan: "free",
          },
        }),
      },
    },
  },
  
  socialProviders: process.env.GOOGLE_CLIENT_ID
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          mapProfileToUser: () => ({ roleSet: false }),
        },
      }
    : {},
});