# DeZora Mobile

A shop desk for phone sales, EMI schedules, customer history, and bank-statement reports. The owner signs in first. Everything else sits behind that login.

Colours follow the Trinity palette: yellow `#FFBD59`, green `#41C185`, blue `#458EE2`, and navy `#2c3e50`.

## Run it

Backend, from `backend`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Frontend, from `frontend`:

```powershell
npm install
npm run dev
```

Open http://127.0.0.1:5173

Owner login: `owner` / `dezora123`

The sample sale is Rohit Kumar, Samsung A35, ₹50,000 with ₹5,000 down and 9 EMIs of ₹5,000.

## Layout

- `frontend` is the React app (desktop and phone, installable as a PWA in a production build).
- `backend` is the FastAPI API. SQLite is the default. Set `DATABASE_URL` to a Postgres URL when you move off the laptop.

On New sale, choose हिन्दी or English, speak, then press Fill the form. The form is read by the same AWS Bedrock model as School ERP. The shop app reads those Bedrock keys from the School ERP `.env` and does not keep a second copy. WhatsApp reminders open a ready `wa.me` message. A job at 9:00 Asia/Kolkata marks due-soon and overdue installments.

Change the shop name and password in `backend/.env` (copy from `.env.example`).
