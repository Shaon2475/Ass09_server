// Run once: npm run seed   (creates admin, tutors, student, 12 tuitions, sample applications)
import "dotenv/config";
import { auth } from "./auth.js";
import { db } from "./db.js";

const mk = async (name, email, password, role) => {
  try { await auth.api.signUpEmail({ body: { name, email, password, role } }); } catch {}
  await db.collection("users").updateOne({ email }, { $set: { role, image: `https://i.pravatar.cc/150?u=${email}`, bio: `${name} on MentorLagbe` } });
};

await mk("Super Admin", "admin@mentorlagbe.com", "Admin@123", "admin");
const tutors = [["Tahmid Rahman", "tutor1@mentorlagbe.com"], ["Sadia Islam", "tutor2@mentorlagbe.com"], ["Arif Hossain", "tutor3@mentorlagbe.com"], ["Farhana Akter", "tutor4@mentorlagbe.com"]];
for (const [n, e] of tutors) await mk(n, e, "Tutor@123", "tutor");
await mk("Nusrat Jahan", "student@mentorlagbe.com", "Student@123", "student");
await db.collection("users").updateOne({ email: "tutor4@mentorlagbe.com" }, { $set: { plan: "pro" } }); // one Pro (verified) tutor for the demo

// [title, subject, classLevel, mode, location, fee, days, tutorIndex]
const rows = [
  ["HSC Higher Math Master Batch", "Math", "HSC", "Online", "Zoom", 2500, 4, 0],
  ["SSC Math Crash Course", "Math", "SSC", "Offline", "Dhanmondi, Dhaka", 2000, 3, 0],
  ["Physics Concepts Made Easy", "Physics", "HSC", "Online", "Google Meet", 2800, 3, 1],
  ["Admission Physics Booster", "Physics", "University", "Offline", "Mirpur, Dhaka", 3200, 4, 1],
  ["Python for Beginners", "Programming", "Adult", "Online", "Zoom", 3000, 3, 2],
  ["Web Development with JavaScript", "Programming", "University", "Online", "Discord", 3500, 4, 2],
  ["IELTS Band 7+ Preparation", "IELTS", "Adult", "Offline", "Gulshan, Dhaka", 4000, 5, 3],
  ["IELTS Speaking & Writing Lab", "IELTS", "Adult", "Online", "Zoom", 3500, 3, 3],
  ["Organic Chemistry Simplified", "Chemistry", "HSC", "Offline", "Uttara, Dhaka", 2600, 3, 1],
  ["Spoken English for Class 6-8", "English", "Class 6-8", "Online", "Google Meet", 1500, 3, 3],
  ["Biology Board Question Solve", "Biology", "SSC", "Offline", "Mohammadpur, Dhaka", 2200, 3, 0],
  ["ICT & Database Fundamentals", "ICT", "HSC", "Online", "Zoom", 2300, 2, 2],
];
const T = db.collection("tuitions");
await T.deleteMany({});
await db.collection("applications").deleteMany({});
const docs = rows.map(([title, subject, classLevel, mode, location, monthlyFee, daysPerWeek, ti], i) => ({
  title, subject, classLevel, mode, location, monthlyFee, daysPerWeek,
  bannerImage: `https://picsum.photos/seed/mentor${i}/800/500`,
  description: `A friendly, exam-focused ${subject} program for ${classLevel} students. Weekly tests, doubt-solving sessions, and printed notes are included. Small batch size so every student gets personal attention.`,
  tutorName: tutors[ti][0], tutorEmail: tutors[ti][1], approvalStatus: "approved", isActive: true, tutorVerified: ti === 3,
    reviews: [], 
  createdAt: new Date(Date.now() - i * 86400000),
}));
const { insertedIds } = await T.insertMany(docs);
await db.collection("applications").insertMany([0, 2, 4].map((i, k) => ({
  tuitionId: insertedIds[i].toString(), tuitionTitle: docs[i].title, subject: docs[i].subject, monthlyFee: docs[i].monthlyFee,
  tutorName: docs[i].tutorName, tutorEmail: docs[i].tutorEmail, studentName: "Nusrat Jahan", studentEmail: "student@mentorlagbe.com",
  studentPhone: "01700000000", preferredSchedule: "Sat, Mon, Wed - 6 PM", studentNote: "I want to improve my exam results.",
  status: ["pending", "accepted", "rejected"][k], appliedAt: new Date(),
})));
console.log("Seed done");
process.exit(0);
