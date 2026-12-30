#!/bin/bash
# Puts Stash on your own Cloudflare account (free plan). Safe to run again to update it.
# Needs Node 22+. Opens a browser window once to sign in to Cloudflare.
set -euo pipefail
cd "$(dirname "$0")/server"
npm install --no-fund --no-audit
npx wrangler whoami | grep -q 'You are logged in' || npx wrangler login
find_db() { npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s.slice(s.indexOf("["))).find(x=>x.name==="stash");console.log(d?d.uuid:"")})'; }
ID=$(find_db)
[ -n "$ID" ] || { npx wrangler d1 create stash </dev/null >/dev/null; ID=$(find_db); }
[ -n "$ID" ] || { echo "Could not create the database."; exit 1; }
sed -i.bak -E "s/\"database_id\": \"[^\"]*\"/\"database_id\": \"$ID\"/" wrangler.jsonc && rm -f wrangler.jsonc.bak
npx wrangler d1 execute stash --remote --file schema.sql --yes
npx wrangler deploy
if ! npx wrangler secret list | grep -q APP_TOKEN; then
  KEY=$(node -e 'console.log(require("crypto").randomBytes(18).toString("base64url"))')
  printf %s "$KEY" | npx wrangler secret put APP_TOKEN
  (umask 077; printf '%s\n' "$KEY" > "$HOME/stash-key.txt")
  echo "Your key is in $HOME/stash-key.txt. Move it to your password manager, then delete that file."
fi
echo "Open the workers.dev address printed above and sign in with your key."
