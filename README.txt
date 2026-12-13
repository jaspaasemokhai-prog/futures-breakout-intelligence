# Futures Breakout Intelligence — proxy edition

This version serves the dashboard and relays Binance public USD-M futures market-data requests through the Node server. Do not open `public/index.html` directly as a file.

## Run locally
1. Install Node.js 18 or newer.
2. Unzip this project.
3. In this folder run: `npm start`
4. Open `http://localhost:3000` in your browser.

## Deploy online
Deploy this folder as a Node web service on a host such as Render or Railway:
- Build command: `npm install` (no dependencies are required)
- Start command: `npm start`
- Set the service port using the host's PORT environment variable (handled automatically).

## Notes
- Uses public Binance USD-M futures market data; no API key is required.
- Binance availability can vary by country/network. The server tries two alternate Binance futures hosts.
- If Binance is blocked from the server's network, the scan will still fail; this is an upstream access limitation, not a trading signal.
- Signals are heuristic research indicators, not guaranteed predictions or financial advice.
