# Bluesky Agent

An automated Bluesky / AT Protocol agent bot written in modern TypeScript, powered by [`@atproto/lex`](https://github.com/bluesky-social/atproto) and [`@atproto/lex-password-session`](https://github.com/bluesky-social/atproto).

The agent handles authenticated sessions, creates posts using typed AT Protocol lexicons, self-labels the account as a bot, and runs recurring posts on a configurable cron schedule.

---

## Features

- **AT Protocol Authentication**: Secure session management using `@atproto/lex-password-session`.
- **Type-Safe Lexicon Integration**: Built with `@atproto/lex` schemas (`app.bsky.feed.post`, `app.bsky.actor.profile`).
- **Bot Self-Labeling**: Automatically declares the account with the `bot` self-label (`com.atproto.label.defs#selfLabels`) to adhere to Bluesky platform etiquette.
- **Scheduled Automated Posts**: Background scheduling powered by `cron` (default: every 3 hours).
- **Modern ESM**: Native ECMAScript Modules with Node.js and TypeScript.

---

## Prerequisites

- **Node.js** (v20+ recommended)
- **npm** (or `pnpm` / `yarn`)
- A **Bluesky Account**
- A **Bluesky App Password** (create one at **Settings → Privacy & Security → App Passwords** in the Bluesky app; never use your main account password)

---

## Installation & Setup

1. **Clone the repository:**

   ```bash
   git clone git@github.com:fhperuchi/bluesky-agent.git
   cd bluesky-agent
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Copy the example environment file:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` with your Bluesky credentials:

   ```env
   BOT_PDS="https://bsky.social"
   BOT_HANDLE="your-handle.bsky.social"
   BOT_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   ```

---

## How to Run

### Run the Agent

Start the agent directly:

```bash
npm run mentions
```

_(Equivalent to running `npx tsx src/mentions.ts`)_

When started, the agent will:

1. Authenticate with your PDS using your app password.
2. Publish an initial post (`🙂`).
3. Apply the `bot` self-label to your Bluesky profile (preserving any existing profile data).
4. Keep running in the background, publishing a post every 3 hours according to the cron schedule (`0 */3 * * *`).

### Type Checking

### Running the Security Firehose Monitor

Start the local Valkey database using Docker Compose:

```bash
docker compose up -d
```

Stream public posts in real-time and detect security vulnerabilities, CVEs, and exploits:

```bash
npm run firehose
```

Detections are displayed in real-time in the console, recorded to `vulnerabilities.jsonl`, and any identified CVEs are saved in Valkey using each CVE ID (e.g. `CVE-2025-12345`) as the key. You can inspect stored CVEs locally with:

```bash
docker compose exec valkey valkey-cli KEYS "CVE-*"
docker compose exec valkey valkey-cli GET "CVE-2025-12345"
```

### Type Checking & Formatting

Verify TypeScript compilation:

```bash
npm run typecheck
```

Format code and check compliance:

```bash
npm run format
npm run check
```

---

## Deploy to Kubernetes

The Helm chart in `deploy/bluesky-agent` deploys the security dashboard and the firehose monitor from the `Dockerfile` image, and a separate password-protected Valkey instance that stores their data on a volume. It does not run the mentions bot, because the image doesn't start it.

1. **Build the image**:

   ```bash
   docker build -t bluesky-agent:1.0.0 .
   ```

   A Docker Desktop cluster created with **kubeadm** can use the image right away. One created with **kind** has its own image store, so copy the image into each node listed by `kubectl get nodes`:

   ```bash
   docker save bluesky-agent:1.0.0 | docker exec -i desktop-control-plane ctr --namespace k8s.io images import -
   ```

2. **Create a Secret with your Gemini key** (optional; without it, posts are matched by keyword only). This reads the key from your `.env` file:

   ```bash
   kubectl create namespace bluesky-agent
   (set -a; . ./.env; printf %s "$GEMINI_API_KEY") |
     kubectl --namespace bluesky-agent create secret generic bluesky-agent --from-file=GEMINI_API_KEY=/dev/stdin
   ```

3. **Install the chart.** Leave out `--set existingSecret` if you skipped step 2:

   ```bash
   helm upgrade --install bluesky-agent deploy/bluesky-agent \
     --namespace bluesky-agent --create-namespace \
     --set existingSecret=bluesky-agent --wait
   ```

4. **Test it and open the dashboard** at <http://localhost:3001>:

   ```bash
   helm test bluesky-agent --namespace bluesky-agent
   kubectl --namespace bluesky-agent port-forward service/bluesky-agent 3001:80
   ```

For a remote cluster such as Amazon EKS, push the image to a registry and set `image.repository` and `image.tag`. An Ingress is available with `ingress.enabled=true` and needs an ingress controller. The dashboard has no login, so don't expose it publicly. All settings are in [`values.yaml`](deploy/bluesky-agent/values.yaml).

### Deploy with Argo CD

[`deploy/argocd/application.yaml`](deploy/argocd/application.yaml) has Argo CD deploy the chart from the `main` branch. Build the image and create the `bluesky-agent` Secret first (steps 1 and 2), then:

```bash
kubectl apply -f deploy/argocd/application.yaml
```

Sync is automatic, with pruning and self-heal: Argo CD deploys what is merged into `main` and undoes changes made by hand. Without the Gemini Secret, remove `existingSecret` from the file.

### Storage

By default the chart runs Valkey as its own StatefulSet and generates its password. To use an existing server instead, such as Amazon ElastiCache for Valkey, put its URL in a Secret and turn the bundled one off:

```bash
kubectl --namespace bluesky-agent create secret generic valkey-url \
  --from-literal=VALKEY_URL='rediss://default:<password>@<host>:6379'
helm upgrade --install bluesky-agent deploy/bluesky-agent --namespace bluesky-agent \
  --set valkey.enabled=false --set externalValkey.existingSecret=valkey-url --wait
```

Uninstalling the chart keeps the bundled Valkey's volume. To delete the stored CVEs too:

```bash
kubectl --namespace bluesky-agent delete pvc data-bluesky-agent-valkey-0
```

---

## Project Structure

```text
bluesky-agent/
├── src/
│   ├── mentions.ts        # Main bot logic (login, makePost, labelAsBot, cronJob)
│   └── lexicons/          # Generated AT Protocol TypeScript definitions
├── lexicons/              # AT Protocol lexicon JSON schemas
├── deploy/bluesky-agent/  # Helm chart
├── .env.example           # Example environment template
├── package.json           # Package metadata and scripts
├── tsconfig.json          # TypeScript configuration
└── README.md              # Project documentation
```

---

## Customization

- **Post Content**: Edit `makePost()` in `src/mentions.ts` to customize text, facets, links, or media embeds.
- **Cron Schedule**: Modify `scheduleExpression` in `cronJob()` (`src/mentions.ts`) using standard cron syntax (e.g., `'0 */3 * * *'` for every 3 hours).

---

## License

ISC

<!-- test PR -->
