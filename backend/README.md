## 📁 `backend/README.md`

# 🧠 Mini CRM – Backend (Node.js + MongoDB)

This is the **Node.js + Express** backend for the Mini CRM app. It handles customer and order ingestion, campaign logic, delivery simulation, authentication, and multi-tenant workspace administration, with AI integrations using Groq GPT-OSS.

---

## ⚙️ Tech Stack

- Node.js + Express
- MongoDB + Mongoose
- Passport.js (Google OAuth)
- JWT for route protection
- Groq GPT-OSS API (`openai/gpt-oss-120b` via the OpenAI-compatible endpoint)
- dotenv, cookie-parser, cors, express-session

---

## 📁 Folder Structure

````

backend/
├── models/             # Mongoose schemas (Customer, Order, Campaign, Log)
├── controllers/        # CRUD logic for each feature
├── routes/             # All REST API endpoints
├── middleware/         # Auth middleware
├── services/           # AI logic (Groq GPT-OSS) and domain services
├── config/             # MongoDB connection
├── auth/               # Google OAuth setup
└── server.js           # Entry point

````

---

## 🔧 Setup Instructions

### 1. Install Dependencies
```bash
cd backend
npm install
````

### 2. Environment Variables

Create a `.env` file:

```
PORT=5000
MONGODB_URI=<your-mongodb-uri>
JWT_SECRET=your_jwt_secret
CLIENT_URL=http://localhost:5173

GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
```

###### AI and platform administration

```env
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b
PLATFORM_ADMIN_EMAILS=admin@yourcompany.com
```

`GROQ_API_KEY` is required for the three AI endpoints. `PLATFORM_ADMIN_EMAILS` is an
optional comma separated allow list that bootstraps platform console access; the
durable flag is `User.isPlatformAdmin`.

### 3. Run Dev Server

```bash
npm run dev
```

### Deploy on Render without a compile step

Set the Render service's **Root Directory** to `backend`, **Build Command** to
`npm install`, and **Start Command** to `npm run dev`. `tsx` is a production
dependency so the dev command remains available when Render omits development
dependencies. Configure the required environment variables in Render's
dashboard before deploying.

---

## 📬 API Endpoints

### 🔐 Auth

* `GET /auth/google` → initiate Google login
* `GET /auth/google/callback` → handle redirect
* `GET /auth/me` → return user info

### 👥 Customers

* `POST /api/customers` → add customer
* `GET /api/customers` → list customers

### 🛒 Orders

* `POST /api/orders` → create order
* `GET /api/orders` → list orders (populated)

### 📣 Campaigns

* `POST /api/campaigns` → create campaign (returns matched customers)
* `GET /api/campaigns` → list all campaigns

### ✉️ Logs

* `POST /api/logs/simulate` → simulate message delivery
* `GET /api/logs/:campaignId` → view logs for campaign

### 🤖 AI

* `POST /api/ai/segment` → prompt → MongoDB rule
* `POST /api/ai/messages` → prompt → message suggestions

---

## 📊 Data Models

* **Customer**: name, email, phone, totalSpend, totalOrders, lastOrderDate
* **Order**: customerId (ref), amount, createdAt
* **Campaign**: name, message, createdBy, segmentRules, audienceSize
* **CommunicationLog**: campaignId, customerId, message, status, vendorResponse

---

## 🧠 Groq GPT-OSS AI Output

**Prompt:**

```
"Users who spent over 10000 and ordered less than 3 times"
```

**Model output (validated against the field/operator allow list):**

```json
{
  "totalSpend": { "gt": 10000 },
  "totalOrders": { "lt": 3 }
}
```

---

## 🔐 Auth Flow

* User hits `/auth/google`
* Auth callback redirects with JWT
* JWT is verified in protected routes via middleware

---

## 📦 Deployment Ready

* CORS configured
* MongoDB cloud supported
* Works with Render, Railway, or Fly.io
* Integrated with frontend hosted on Vercel

---

## 👨‍💻 Author

**Shinkhal Sinha**
🌐 [shinkhal-sinha.online](https://shinkhal-sinha.online)
📫 [shinkhalsinha@gmail.com](mailto:shinkhalsinha@gmail.com)

---

