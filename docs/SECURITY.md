# Okeat Security Overview

[English](#english) | [עברית](#עברית)

<a id="english"></a>

## English

Last review: December 2026.

### Sign-in
- No passwords are stored. Users sign in with a one-time email code or link, or with Google, through Supabase Auth.
- Only confirmed accounts can add, confirm, report or edit information. Browsing stays open to everyone.
- The owner accounts behind the site (GitHub, Vercel, Supabase, Google) all use two-factor authentication.

### Browser security headers
Set in `next.config.mjs` for every page:
- `Strict-Transport-Security` (HTTPS only, one year)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: SAMEORIGIN` and CSP `frame-ancestors 'self'` (no embedding on other sites)
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`: camera and location for this site only, no microphone
- A light `Content-Security-Policy`: `base-uri 'self'`, `object-src 'none'`, `upgrade-insecure-requests`
- The `X-Powered-By` header is turned off

### Keys and secrets
- `.env` files are never committed (`.gitignore`).
- The Supabase service role key is used only by import scripts on the owner's computer, never in the browser or in hosting settings.
- The Mapbox token in the code is a public token, meant for the browser.

### Database (Supabase)
- Row Level Security is on for every table.
- Private tables (contact messages, owner codes, admin log, reports, visit stats) are closed to visitors and read only through checked functions (`0054`).
- Open "insert anything" policies found by the Supabase Security Advisor were removed (`0053`).
- Profiles expose only public columns. Users can change only their display name, never their role (`0019`).
- New places are cleaned on insert: nobody can mark themselves as the verified owner (`0019`).
- Every admin function checks `is_admin()`. Admins cannot change their own role (`0013`).

### Limits against flooding and abuse
| Action | Limit |
|---|---|
| Sign-in emails | Supabase Auth built-in limits |
| New places | 15 per user per day |
| Place suggestions | 30 per user per day |
| Owner requests | 3 per user per day |
| Certificate reading (AI) | 20 per user per hour |
| Contact form, signed in | 5 per user per hour |
| Contact form, not signed in | 20 per hour for all such visitors together (`0057`) |
| Reports, votes, reviews | One per place per user |
| Lists | 20 per user, 100 places per list |
| Error reports from browsers | 5 per page visit, 200 distinct errors stored |

### Uploads
- Certificate and place photos: images only (JPEG, PNG, WEBP, HEIC), up to 5MB.
- Nobody can list the storage folders.

### CSRF and CORS
- The site has no open cross-origin API. The few server routes check the signed-in user and the file owner.
- Session cookies use `SameSite=Lax`, so other sites cannot send signed-in requests in the user's name.

### Monitoring
The admin page shows browser errors, the admin action log, reports, sign-in email counts and usage against service limits.

### Backups and tests
- `tools/BACKUP-OKEAT.bat` saves a backup before database changes.
- Automated tests run on every push (GitHub Actions).

### Known and accepted
- The Content-Security-Policy is light on purpose, so the map, Google sign-in and analytics keep working.
- There are no automatic alerts. The admin page is checked by hand.
- If the anonymous contact form limit is reached, visitors who are not signed in wait up to an hour. Signed-in users are not affected.

### Reporting a problem
Found a security issue? Write to okeat.site@gmail.com.

---

<a id="עברית"></a>

<div dir="rtl">

## עברית

בדיקה אחרונה: דצמבר 2026.

### התחברות
- באתר לא נשמרות סיסמאות. מתחברים עם קוד או קישור חד־פעמי במייל, או עם Google, דרך Supabase Auth.
- רק חשבונות מאומתים יכולים להוסיף, לאשר, לדווח ולערוך. הצפייה פתוחה לכולם.
- חשבונות הניהול של האתר (GitHub, Vercel, Supabase, Google) מוגנים באימות דו־שלבי.

### כותרות אבטחה
מוגדרות ב־`next.config.mjs` לכל הדפים: HTTPS בלבד, חסימת הטמעה באתרים אחרים, `nosniff`, מדיניות Referrer, הרשאות מצלמה ומיקום לאתר בלבד, CSP בסיסי, וכיבוי הכותרת `X-Powered-By`.

### מפתחות וסודות
- קבצי `.env` לא עולים ל־GitHub.
- מפתח ה־service role של Supabase משמש רק סקריפטים במחשב של בעלת האתר.
- מפתח Mapbox שבקוד הוא מפתח ציבורי שמיועד לדפדפן.

### מסד הנתונים
- כל הטבלאות מוגנות ב־Row Level Security.
- טבלאות פרטיות סגורות לגולשים ונקראות רק דרך פונקציות שבודקות הרשאה (`0054`).
- הוסרו מדיניויות פתוחות שהתגלו בבדיקת Supabase (`0053`).
- משתמשים יכולים לשנות רק את השם שלהם, לא את התפקיד (`0019`).
- כל פונקציית ניהול בודקת `is_admin()`, ומנהל לא יכול לשנות את התפקיד של עצמו (`0013`).

### הגבלות נגד הצפה
מקומות חדשים: 15 ביום. הצעות תיקון: 30 ביום. בקשות בעלות: 3 ביום. קריאת תעודות: 20 בשעה. טופס צור קשר: 5 בשעה למחובר, 20 בשעה לכל הגולשים הלא מחוברים יחד (`0057`). דיווח, הצבעה וביקורת: אחד לכל מקום. מיילי התחברות: לפי המגבלות של Supabase.

### העלאות
תמונות בלבד, עד 5MB, ואי אפשר לראות רשימה של הקבצים.

### CSRF ו־CORS
אין לאתר API פתוח לאתרים אחרים, ועוגיות ההתחברות מוגדרות `SameSite=Lax`.

### ניטור, גיבוי ובדיקות
דף הניהול מציג שגיאות, יומן פעולות, דיווחים ושימוש מול המגבלות. לפני שינויים במסד הנתונים יש גיבוי (`tools/BACKUP-OKEAT.bat`), ובכל Push רצות בדיקות אוטומטיות.

### מה ידוע ומקובל
- ה־CSP בסיסי בכוונה, כדי שהמפה וההתחברות ימשיכו לעבוד.
- אין התראות אוטומטיות. בודקים את דף הניהול ידנית.
- אם מגיעים למגבלת טופס צור קשר לגולשים לא מחוברים, הם ממתינים עד שעה. משתמשים מחוברים לא מושפעים.

### דיווח על בעיה
מצאתם בעיית אבטחה? כתבו ל־okeat.site@gmail.com.

</div>
