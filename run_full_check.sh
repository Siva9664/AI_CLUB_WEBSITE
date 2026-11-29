#!/usr/bin/env bash
set -Eeuo pipefail

REPORT="/home/shiva/Projects/DRAFT_AI_CLUB_WEBSITE/full_test_report.txt"
{
  echo "========== AI CLUB FULL LOCAL CHECK =========="
  echo

  # Node version
  echo "Node version:"
  node --version || echo "ERROR: node not found"
  echo "npm version:"
  npm --version || echo "ERROR: npm not found"
  echo

  # Install dependencies
  echo "=== Installing dependencies ==="
  if npm install; then
    echo "npm install: SUCCESS"
  else
    echo "npm install: FAILED"
  fi
  echo

  # Security audit
  echo "=== Security audit ==="
  if npm audit; then
    echo "npm audit: SUCCESS (no vulnerabilities)"
  else
    echo "npm audit: WARNINGS (audit completed with issues)"
  fi
  echo

  # Tests
  echo "=== Running tests ==="
  if npm test; then
    echo "npm test: SUCCESS"
  else
    echo "npm test: FAILED"
  fi
  echo

  # Build
  echo "=== Production build ==="
  if npm run build; then
    echo "npm run build: SUCCESS"
  else
    echo "npm run build: FAILED"
  fi
  echo

  # Lint
  echo "=== Lint check ==="
  if npm run lint; then
    echo "npm run lint: SUCCESS"
  else
    echo "npm run lint: FAILED"
  fi
  echo

  # Start dev server in background
  echo "=== Starting local demo (dev server) ==="
  npm run demo:dev &
  DEMO_PID=$!
  sleep 5

  # Basic endpoint checks (assuming http://localhost:3000)
  echo "=== Checking local demo endpoint ==="
  if curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 | grep -q 200; then
    echo "Local demo reachable: SUCCESS"
  else
    echo "Local demo reachable: FAILED"
  fi

  # Simple page checks – example home page
  echo "=== Checking home page content ==="
  if curl -s http://localhost:3000 | grep -q "<title>"; then
    echo "Home page content: SUCCESS"
  else
    echo "Home page content: FAILED"
  fi

  # Stop dev server
  kill $DEMO_PID || true
  wait $DEMO_PID 2>/dev/null || true
  echo "=== Demo server stopped ==="
  echo
  echo "========== TESTING COMPLETED =========="
} > ""

cat ""
