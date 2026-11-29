# CampusFest Growth Center

Growth APM assignment, Challenge A (Attendee Growth)
Himanshi Garg, roll number 23B0433, 23b0433@iitb.ac.in

**Live product:** https://campusfest-growth-center-two-rose.vercel.app/

## 1. What this is

I built a small web app that a fest marketing team can use every day. It has a dashboard, a campaign and task manager, a planner and an AI chatbot. My three slides are based on the same numbers the app shows.

I chose **Challenge A** because the attendee data tells a clear story once it is counted the right way. I chose **Delhi NCR** because it has a very large student base and the metro makes every campus easy to reach.

**What I found in one line:** last year the fest missed its goal by 150 people, and the reason was not reach. More than half the budget went to paid social and creators, and half of the people who signed up from those channels never came.

## 2. What the app can do

| Tab | What I use it for |
|---|---|
| Overview | See goals against actual numbers, the full funnel, alerts, the weekly trend and data checks. |
| Campaigns | Compare all campaigns. Each one gets a call: SCALE, FIX, STOP or HOLD. Click a row to see which funnel step is weak. |
| Planner | Change the budget for each channel and see how many people I can expect. |
| Tasks | Add tasks with an owner, a due date and a status. |
| Data and definitions | Upload a changed dataset, go back to the original, add daily numbers, add a new goal. |
| AI analyst | Ask questions in plain English. It answers from the data in the app and can draft tasks. |

The app opens in dark mode. The button in the top bar switches between dark and light mode, and the choice is remembered.

Two things I want reviewers to try:

- **The date picker at the top.** Pick any day and the whole app shows what was known at the end of that day. Try 2025-03-10 and 2025-04-20.
- **Upload changed dataset** in the Data tab. Upload an Excel file with the same sheet names and every chart and every chatbot answer is calculated again. "Restore original dataset" brings the given data back. The original file is also in this folder as `Attendee_Dataset_original.xlsx`.

## 3. How to run it

### On my laptop

```
cd growth-center
python3 -m http.server 8000
```

Then I open http://localhost:8000. The dashboard, planner and tasks work straight away. For the chatbot I click **AI analyst → Settings** and paste an API key. It works with a **Groq** key (from console.groq.com, starts with `gsk_`) or a **Gemini** key (from Google AI Studio). The app finds out which one it is from the key. The key stays in my browser only.

### On Vercel

1. Push this folder to GitHub and import it in Vercel (preset: Other, no build command). Or run `npx vercel --prod` inside the folder.
2. In Project → Settings → Environment Variables, add **one** key: `GROQ_API_KEY` or `GEMINI_API_KEY`. The model is optional: `GROQ_MODEL` (default `openai/gpt-oss-120b`) or `GEMINI_MODEL` (default `gemini-3.5-flash`). If I add both keys, Groq is used unless I also set `LLM_PROVIDER=gemini`.
3. Redeploy. Now anyone with the link can use the chatbot. The key stays on the server.

If the model is not available for the key, the app tries another one by itself.

## 4. Files

| File | What it is |
|---|---|
| `index.html` | Page layout and styles. |
| `engine.js` | All the maths: removing duplicates, numbers for any date, the scale/fix/stop rules, the planner. |
| `app.js` | The screens, saving, file upload, task and data forms. |
| `chat.js` | The chatbot: its tools, the chat loop and the confirm cards. |
| `api/chat.js` | A small server function that calls Groq or Gemini so the key is hidden. |
| `data.js` | The given dataset as JSON. |
| `xlsx.full.min.js` | SheetJS library, used to read an uploaded Excel file. |

## 5. How I count things

The dataset has some traps. I handle them the same way everywhere, including in the chatbot.

| My rule | What it changed |
|---|---|
| A row with a repeated ID is a copy. I count it once. | 26 rows removed (2 daily marketing, 4 status history, 20 check-ins). |
| I only count external people. Staff, internal and test records are left out. | 60 people and 40 registrations left out. |
| A registration's status is its latest status on or before the chosen date. | Final: 2,500 confirmed, 183 cancelled, 88 waitlisted, 29 interested. |
| A person attended only if they have a check-in that is both admitted and verified. | 3,370 check-in records become 2,050 people. 80 denied or pending records are not counted. |
| Spend is the net amount. Negative rows are refunds from vendors. | Total spend is ₹2,74,000. |
| Ad views, clicks, site visits and form starts are counts of events, not people. | I never add up reach and call it "unique people". |
| A registration belongs to the campaign recorded on it. Walk-ins have no campaign. | 125 people came without registering. |

## 6. What I learnt from the 2025 data

All numbers are as of 20 April 2025.

**The result.** 3,625 people identified → 2,800 registered → 2,500 confirmed → 1,925 attended. Add 125 walk-ins and the total is **2,050 people. The goal was 2,200.** Spend was ₹2,74,000 out of ₹3,00,000, so one attendee cost ₹2,74,000 / 2,050 = ₹134.

| Campaign | Spend | Registered | Attended | Show-up rate | ₹ per registration | ₹ per attendee |
|---|---|---|---|---|---|---|
| Campus Ambassadors | ₹42,000 | 520 | 390 | 75% | ₹81 | ₹108 |
| College Partnerships | ₹31,000 | 450 | 385 | 86% | ₹69 | ₹81 |
| Student Referrals | ₹19,000 | 350 | 275 | 79% | ₹54 | ₹69 |
| Community Groups | ₹16,000 | 200 | 165 | 83% | ₹80 | ₹97 |
| Organic Search | ₹14,000 | 250 | 195 | 78% | ₹56 | ₹72 |
| Paid Social | ₹93,000 | 680 | 340 | 50% | ₹137 | ₹274 |
| Creator Partners | ₹59,000 | 350 | 175 | 50% | ₹169 | ₹337 |

In my slides I group these channels into three kinds of users. **The Invited** came through a friend, an ambassador or a club (Campus Ambassadors, College Partnerships, Student Referrals). **The Seekers** came looking for us (Organic Search, Community Groups). **The Scrollers** saw an ad or a creator post (Paid Social, Creator Partners). These names are mine; the dataset only has the channel.

My North Star is the number of unique people who actually walk in. Sign-ups and show-up rate are the two inputs. Cost per attendee, venue fill and cancel rate are my guardrails.

The eight things that shaped my plan:

1. **The problem was show-up, not reach.** Paid Social and Creator Partners took (93,000 + 59,000) / 2,74,000 = 55% of the money but brought only 515 of 2,050 people (25%). If their 1,030 registrants had shown up at 80% and not 50%, we would have had 2,050 + 1,030 × 0.30 = 2,359 people. That is above the goal.
2. **Reminder emails did not help.** People who got them showed up at 69%. People who did not also showed up at 69%.
3. **Brochure downloads are a good early sign.** People who downloaded the brochure showed up at 75%, others at 62%. In Paid Social only 26% of registrants downloaded it, in Creator Partners 36%. In the other channels it was 57 to 80%. This is a link I noticed, not proof that one causes the other. I use it only as a warning sign.
4. **The warning was there early.** On 10 March, Paid Social's cost per registration was ₹128 against ₹126 overall, so it looked fine. But only 25% of its registrants had downloaded the brochure (the middle value across channels was 59%) and 9.2% had already cancelled.
5. **Seats were wasted.** 88 people were on the waitlist and none of them got in. At the same time 575 confirmed people did not come.
6. **College Partnerships has a form problem.** It has the best show-up rate (86%) but only 16% of its site visitors start the form. The middle value is 25%.
7. **Day 2 had space.** 1,430 people came on day 1 and 1,345 on day 2. Only 725 came on both days.
8. **Some demand was left on the table.** 825 identified people never registered. 275 of them had started the form.

## 7. How I built the target (Slide 1)

The Planner tab uses the same model. The buttons there (2025 actual, 2026 base, 2026 stretch) give the slide numbers.

For each campaign I take last year's spend `S`, registrations `R`, cost per registration `c = S / R` and show-up rate `h`.

- If the new budget `B` is less than or equal to `S`: registrations = `R × B / S`.
- If `B` is more than `S`: registrations = `R + (B − S) / (c × m)`. Here `m` makes extra sign-ups cost more. I use 1.6 for base and 1.3 for stretch.
- If I expect a better form, I multiply registrations by `1 + uplift %`.
- Attendees = registrations × (`h` + any show-up improvement), capped at 95%.
- Freeing the waitlist adds registrations × waitlist share × show-up rate of confirmed people.
- Day-2 friends = (registered attendees + walk-ins) × 0.70 × friend rate. 0.70 is the day-1 share (1,430 / 2,050).

| | 2025 actual | 2026 base | 2026 stretch |
|---|---|---|---|
| Channel budget | ₹2,74,000 | ₹2,70,000 | ₹2,70,000 |
| Tools and reserve | – | ₹30,000 | ₹30,000 |
| Registrations | 2,800 | 3,037 | 3,652 |
| Registered people who attend | 1,925 | 2,423 | 3,114 |
| Walk-ins | 125 | 125 | 200 |
| Day-2 friends | 0 | 89 | 277 |
| **Total attendees** | **2,050** | **2,637** | **3,591** |
| Cost per attendee | ₹134 | ₹114 | ₹84 |

Base budgets: Ambassadors ₹80k, College Partnerships ₹60k, Referrals ₹50k, Community ₹24k, Organic ₹14k, Paid Social ₹30k, Creators ₹12k.

How much each bet adds, when I add them one after another:

| Step | Base | Stretch |
|---|---|---|
| 2025 result | 2,050 | 2,050 |
| Bet 1: move the money | +409 | +587 |
| Bet 3: squad sign-up | +0 | +323 |
| Bet 4: show-up nudges | +29 | +208 |
| Bet 2: free the waitlist | +60 | +71 |
| Bet 5: day-2 friend pass and walk-ins | +89 | +352 |
| Total | 2,637 | 3,591 |

## 8. How I ranked the bets (Slide 2)

I used ICE. I gave each bet a score from 1 to 5 for Impact (how many people it adds), Confidence (how sure the 2025 data makes me) and Ease (how easy it is with ₹3 lakh). Then I multiplied the three.

| Rank | Bet | I | C | E | Score | My call |
|---|---|---|---|---|---|---|
| 1 | Move money from cold social to friend-led channels | 5 | 4 | 3 | 60 | Double down |
| 2 | Free the waitlist and overbook carefully | 2 | 5 | 5 | 50 | Do it now |
| 3 | Squad sign-up for college clubs | 4 | 3 | 4 | 48 | Double down if the test wins |
| 4 | Show-up nudges (WhatsApp QR pass, calls) | 3 | 3 | 3 | 27 | Test with a holdout group |
| 5 | Day-2 friend pass | 4 | 2 | 3 | 24 | Small pilot |

What I am cutting: big creator deals (₹337 per attendee), paid social for new audiences (₹274 per attendee) and more reminder emails (no effect).

## 9. The rules behind SCALE, FIX and STOP (Slide 3)

These are the starting values. I can change them in the Campaigns tab.

- **STOP** when a campaign's cost per expected attendee is 1.75 times the overall cost or more.
- **SCALE** when it is 0.85 times the overall cost or less, and its quality is at least as good as overall.
- **FIX** when the cost is fine but one funnel step is below 0.75 times the middle campaign, or more than 8% of its registrants have cancelled.
- **Not enough data** when a campaign has fewer than 30 registrations.

Before the fest there are no check-ins. So "expected attendee" means confirmed registrations × an assumed show-up rate (75% to start, and I can change it). After the fest the app uses real attendance.

Why ₹180 is my stop line for Bet 1: paid retargeting costs ₹137 per registration and 60% show up, so one attendee costs ₹228. A friend-led registration with 80% show-up costs the same per attendee at 228 × 0.80 ≈ ₹180. Above that, friend-led channels are no longer cheaper.

## 10. How the chatbot works

The chatbot does not see the raw tables and I told it not to do maths in its head. It calls tools, and the tools run my engine on the data that is loaded right now. So if I change the data, the date, the rules or the tasks, the answers change too.

| Tool | What it does |
|---|---|
| `get_overview` | Funnel totals, goals, budget, projection, attendance, task counts. |
| `get_campaign_metrics` | All numbers for each campaign. |
| `diagnose_campaigns` | The SCALE / FIX / STOP call for each campaign, with reasons. |
| `compare_dates` | What changed between two dates. |
| `get_timeseries` | One number by day, week or month. |
| `query_records` | Filter, group and count any table. This is for questions I did not plan for. If a field does not exist, it says so. |
| `simulate_plan` | "What if I move this much money" projections. |
| `list_tasks`, `propose_task`, `propose_task_update` | Read tasks and suggest new ones. A task is saved only after I click Confirm. |
| `calculate` | Exact arithmetic. |
| `get_data_dictionary` | Definitions and the list of things the data cannot answer. |

The rules I gave it: every number must come from a tool; say clearly what is a fact, what is an assumption and what is its own reading; do not claim that a campaign "caused" something; if the data cannot answer, say that first. Under every answer there is a "Data used" link that shows which tools it called and what came back.

### Questions to test it with

1. "Did we hit the attendee goal, and why or why not?"
2. Follow-up: "Which of those two channels is worse, and by how much per attendee?"
3. "What share of spend went to Paid Social and Creator Partners together?" (should say 55%)
4. "How many check-in records were there, and how many unique attendees?" (3,370 and 2,050)
5. Set the date to 2025-03-10 and ask: "Are we on track?" (should give a projection and say it is based on an assumption)
6. "What changed between 27 March and 10 April?"
7. "If I move ₹20,000 from Paid Social to Student Referrals, what happens?"
8. "Propose tasks for the two biggest problems." Confirm one, dismiss one, then ask "What tasks are open for Paid Social?"
9. "How many unique people did we reach?" (should say the data cannot answer this)
10. "Which college sent the most attendees?" (should say there is no college field)
11. "Did the reminder emails make people attend?" (should say there is no proof; 69% against 69%)
12. Add ₹50,000 of spend to Organic Search in the Data tab, then ask: "Is Organic Search still the cheapest channel?"
13. Upload a changed Excel file and ask question 1 again.

## 11. What is a fact and what is my assumption

**Facts with a source**

- All campaign, funnel, cost and attendance numbers come from the given Attendee dataset (CampusFest 2025, which is made-up data).
- Delhi had 7,36,762 university enrolments in 2016-17. This is from the All India Survey on Higher Education, as reported by Frontline on 8 June 2018: https://www.pressreader.com/india/frontline/20180608/281565176429733. I use it only to check that my target is small compared to the market. The number is old and includes distance learners.

**My assumptions**

- Extra spend buys registrations at 1.6 times last year's cost (1.3 times in stretch). I have not seen this in the data.
- The show-up improvements, the better form and the friend-pass rate. Each one has a test and a stop rule on Slide 3.
- People on the waitlist would show up like other confirmed people if we let them in.
- The venue can hold about 2,500 people on the busiest day. This is not in the data and must be checked.
- Last year's costs will be similar for a fest of this size in Delhi NCR.
- A 75% show-up rate for projections before the fest.
- The sample tasks in the Tasks tab are examples I added.

## 12. Tools I used

- **Claude (Anthropic)** as my assistant for exploring the data, writing the code and drafting text. The choice of challenge, city, bets, limits and assumptions is mine, and I checked the results as listed below.
- **Groq API or Google Gemini API** for the chatbot inside the app. The app supports both; I only need one key.
- **SheetJS 0.18.5** to read uploaded Excel files. I used it as it is.
- **Vercel** to host the app.
- **Playwright** to test the app in a browser.

I did not use any template or UI framework. The app is plain HTML, CSS and JavaScript.

### What I checked

- I calculated the main numbers a second time in Python (pandas) and they match the app: 3,625 identified, 2,800 registered, 2,500 confirmed, 2,050 attendees, ₹2,74,000 spend, and all seven campaign rows.
- A browser test checked that: all five tabs open without errors; changing the date changes the numbers; adding a daily entry changes spend and costs; the chatbot tools return the right values; asking for a field that does not exist gives an error and not a guess; the chat loop and the Confirm card create a task; everything is still there after a refresh; uploading the original Excel file gives the same numbers.

## 13. What is not perfect yet

- **Chatbot testing.** During the build, the chatbot's tools and the confirm flow were tested with stand-in replies in both the Gemini and the Groq format, not with a real model. With a real key, please run the questions in section 10. The quality of the answers depends on the model.
- **Saving is per browser.** Tasks, decisions and entries are saved in the browser I use. There is no login or shared database, so two people do not see each other's changes.
- **Manual entry is limited.** I can add daily marketing numbers and new goals by hand. Registrations and check-ins change only when I upload a new dataset.
- **The chatbot can still make mistakes.** The tools stop it from inventing numbers only if it uses them. The "Data used" link is there so anyone can check.
- **The planner is simple.** It uses one number for rising costs and does not model how channels affect each other.
- **One source per person.** The data records only one campaign per registration, so I cannot split credit between channels.
- **Free-tier limits.** Free Groq and Gemini keys have a limit on tokens per minute and per day. A long question can hit it. The app waits and tries again by itself, but a busy demo can still be slow for a minute. Pressing Clear in the chat keeps requests small.
- **Upload format.** The uploaded file must be .xlsx with the same sheet and column names as the original.
