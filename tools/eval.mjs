// Run: node tools/eval.mjs   (heuristics only, no model). Prints recall / false positives per case.
// `sensitive` = strings that must end up scrubbed; `keep` = strings that must survive.
import { detect, apply } from "../scrub.js";

export const CASES = [
  { text: "Hi Priyanka, thanks for the update. Regards,\nAnil", sensitive: ["Priyanka", "Anil"], keep: ["Hi", "Regards"] },
  { text: "Priyanka said the invoice is late. Rahul will follow up.", sensitive: ["Priyanka", "Rahul"], keep: ["invoice"] },
  { text: "Had a call with Meera about the contract. Ask Sandeep to review.", sensitive: ["Meera", "Sandeep"], keep: ["contract"] },
  { text: "From: priyanka.sharma@acme.io\nSubject: Q3 numbers\nPriyanka wants them by Friday.", sensitive: ["priyanka.sharma@acme.io", "Priyanka"], keep: ["Q3", "Friday"] },
  { text: "Client: Kavita Rao\nDOB: 14/03/1987\nPhone: 98765 43210", sensitive: ["Kavita Rao", "14/03/1987", "98765 43210"], keep: ["Client"] },
  { text: "Patient name: arjun mehta, born 2 March 1990, seen on Monday.", sensitive: ["arjun mehta"], keep: ["Monday"] },
  { text: "Pay to ravi.k@okaxis or GSTIN 27ABCDE1234F1Z5 before Tuesday.", sensitive: ["ravi.k@okaxis", "27ABCDE1234F1Z5"], keep: ["Tuesday"] },
  { text: "Dear Team, please see the attached report. Thanks, Neha", sensitive: ["Neha"], keep: ["Team", "report"] },
  { text: "Meeting notes: Python migration is on track. Next sync is Thursday.", sensitive: [], keep: ["Python", "Thursday", "Next"] },
  { text: "Jane Doe (jane@acme.com) joined. Jane's manager is Dr. Patel.", sensitive: ["Jane Doe", "jane@acme.com", "Patel"], keep: ["manager"] },
  // --- round 2: harder counterexamples ---
  { text: "Met Anne-Marie Dubois, Sean O'Brien and Ewan McDonald today.", sensitive: ["Anne-Marie", "Dubois", "O'Brien", "McDonald", "Ewan"], keep: ["Met"] },
  { text: "Author: R. K. Narayan and Pratik S. Kulkarni reviewed it.", sensitive: ["Narayan", "Kulkarni"], keep: ["reviewed"] },
  { text: "Smt. Lakshmi Iyer and Mr. Gupta signed. Shri Joshi too.", sensitive: ["Lakshmi Iyer", "Gupta", "Joshi"], keep: ["signed"] },
  { text: "NAME: PRIYANKA SHARMA\nADDRESS: Flat 402, Sai Residency, Baner, Pune 411045", sensitive: ["PRIYANKA SHARMA", "Flat 402", "411045"], keep: ["NAME"] },
  { text: "Ship to 221B Baker Street, London NW1 6XE, or 10 Downing Street.", sensitive: ["221B Baker Street", "10 Downing Street"], keep: ["Ship"] },
  { text: "Zip: 94107 and PIN code: 411001 are on file.", sensitive: ["94107", "411001"], keep: ["on file"] },
  { text: "Account No: 123456789012, IFSC HDFC0001234, Passport No: K1234567.", sensitive: ["123456789012", "HDFC0001234", "K1234567"], keep: ["Account No"] },
  { text: "Call +91-98765-43210, (020) 2567 1234, +1 (555) 123-4567 or +44 20 7946 0958.", sensitive: ["98765-43210", "2567 1234", "555) 123-4567", "7946 0958"], keep: ["Call"] },
  { text: "Invoice 20240115001 and order #1234567890 shipped; tracking: 9400111899223.", sensitive: [], keep: ["20240115001", "1234567890", "9400111899223"] },
  { text: "Server 999.1.1.1 failed; Python 3.11.4.2 installed; real host 192.168.1.10.", sensitive: ["192.168.1.10"], keep: ["999.1.1.1", "3.11.4.2"] },
  { text: "Next Steps\nAction Items\nProject Plan\nRelease Notes\nWeekly Update\nQuarterly Report", sensitive: [], keep: ["Next Steps", "Action Items", "Project Plan", "Release Notes", "Weekly Update", "Quarterly Report"] },
  { text: "Contract with Acme Pvt Ltd and Globex Corporation, via Dear Initech Technologies, and Bank of India.", sensitive: ["Acme Pvt Ltd", "Globex Corporation", "Initech Technologies", "Bank of India"], keep: ["Dear", "Contract"] },
  { text: "We flew from New York to San Francisco, then West Bengal.", sensitive: [], keep: ["We flew"] },
  { text: "Thanks, Priya! Also cc Kiran.", sensitive: ["Priya", "Kiran"], keep: ["Also"] },
  { text: "Reach me at 9876543210 or pay UPI 9876543210@ybl. Mobile no: 9123456789.", sensitive: ["9876543210@ybl", "9123456789"], keep: ["Reach me"] },
];

export function score(cases = CASES) {
  let hit = 0, total = 0, leaks = 0, over = 0, bad = [];
  for (const c of cases) {
    const { spans } = detect(c.text);
    const out = apply(c.text, spans).text;
    for (const s of c.sensitive) { total++; if (!out.includes(s)) hit++; else bad.push(`MISSED  ${s}   <- ${c.text.slice(0, 40).replace(/\n/g, " ")}`); }
    for (const k of c.keep) { if (!out.includes(k)) { over++; bad.push(`OVER    ${k}   <- ${c.text.slice(0, 40).replace(/\n/g, " ")}`); } }
  }
  return { hit, total, over, bad };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = score();
  console.log(r.bad.join("\n"));
  console.log(`\nrecall ${r.hit}/${r.total}   over-scrubbed ${r.over}`);
}
