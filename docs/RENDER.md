# Deploy the DOIT gateway on Render

The Windows app stays on the tester’s machine. Render hosts the gateway that holds the Sarvam and vision keys.

## 1. Push this repo to GitHub

Render deploys from the GitHub repository.

## 2. Create the Render service

1. Open [https://dashboard.render.com](https://dashboard.render.com) and sign in.
2. Click **New** → **Blueprint**.
3. Connect the DOIT GitHub repo.
4. Render will read `render.yaml` and create a web service named `doit-gateway`.

If you prefer a manual service instead of a Blueprint:

1. Click **New** → **Web Service**.
2. Connect the repo.
3. Set **Root Directory** to `apps/gateway`.
4. Set **Runtime** to Node.
5. Set **Build Command** to `npm install && npm run build`.
6. Set **Start Command** to `npm start`.
7. Set **Health Check Path** to `/health`.
8. Choose an instance type. Free works for a small beta; it sleeps when idle.

## 3. Add environment variables

In the service **Environment** tab, add:

| Name | Value |
| --- | --- |
| `SARVAM_API_KEY` | Your Sarvam key |
| `DOIT_GATEWAY_SECRET` | A long random string, for example from `openssl rand -hex 32` |
| `AZURE_OPENAI_API_KEY` | Azure vision key |
| `AZURE_OPENAI_ENDPOINT` | Azure endpoint, such as `https://YOUR-RESOURCE.openai.azure.com` |
| `AZURE_OPENAI_DEPLOYMENT` | `gpt-6.2-sol` |
| `AZURE_OPENAI_API_VERSION` | `2025-01-01-preview` |
| `DOIT_RATE_LIMIT_PER_MIN` | `45` |

Do not put these values in the installer or in git.

## 4. Deploy and copy the URL

Wait until the service is **Live**. Copy the URL, for example `https://doit-gateway.onrender.com`.

Open `https://YOUR-SERVICE.onrender.com/health`. You want:

```json
{ "ok": true, "service": "doit-gateway", "sarvamConfigured": true, "visionConfigured": true, "secretConfigured": true }
```

## 5. Point the Windows app at the gateway

Create `doit-gateway.json` in the repo root:

```json
{
  "url": "https://YOUR-SERVICE.onrender.com"
}
```

Or set `DOIT_GATEWAY_URL` in `.env` on your machine.

Then rebuild the installer:

```bash
npm run dist:win
```

Beta testers install that build. They do not paste API keys. The app asks the Render gateway for a short session and the gateway calls Sarvam and vision.

## Local check

```bash
cd apps/gateway
npm install
npm run dev
```

The local gateway listens on `http://127.0.0.1:8787`.
