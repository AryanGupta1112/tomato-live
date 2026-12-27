# Run Tomato Live locally

Start Docker Desktop. In the repository root run `docker compose up -d --build`. Wait for the API health check and Next.js startup. Compose applies the development schema and seeds demo accounts. Keep this development stack private.

Open [Tomato Live](http://localhost:3002) in separate tabs for each role. Each tab stores its own session. Use a fresh tab or sign out if another role is active. The demo password for all roles is `tomato-demo-123`.

1. Sign in at /rider as rider@tomato.live. Click Go online and leave that page open. Choose Demo to send the fixed kitchen location or Device GPS to share your actual location every five seconds after granting browser permission. Use HTTPS or localhost. The rider must be within the configured search radius. Navigation stops pings. Click Go offline when finished.
2. At /customer use customer@tomato.live or create an account. Set quantity to 1, choose Checkout, enter an address and confirm the coordinates. Place the order, click Complete mock payment and leave tracking open.
3. At /restaurant use restaurant@tomato.live. Match the short order ID, click Accept order and Mark ready.
4. Return to the rider tab and accept the offer within 30 seconds. Click Pick up and Mark delivered. Watch the customer tab update.
5. Sign in at /admin with admin@tomato.live to inspect the latest 100 orders, fleet and dispatch backlog. Maps use external OpenStreetMap tiles. The admin simulator page displays recent evaluation traffic. Run `npm run simulate -- --riders=100 --orders=300 --duration=120` in the project directory after npm ci. The demo host maps PostgreSQL to 55432.

Use `docker compose ps` and `docker compose logs --tail 50 api worker web` for diagnostics. Swagger runs at http://localhost:3001/docs. Stop with `docker compose down` to preserve data.

For local tests run `npm ci`, `npx playwright install chromium`, then `npx playwright test` against the running stack. The workflow test creates a real demo order. Run it without other online riders or concurrent simulations.

