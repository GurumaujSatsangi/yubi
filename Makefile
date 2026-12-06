# One-command targets. `make run` needs only Docker; no API key (the LLM defaults to the offline mock).
IMAGE ?= voice-compliance-firewall

.PHONY: run build test typecheck local eval bench clean

run: build
	docker run --rm -p 3000:3000 $(IMAGE)

build:
	docker build -t $(IMAGE) .

test:
	npm ci && npm run typecheck && npm test

typecheck:
	npm run typecheck

# Same flow without Docker
local:
	npm ci && npm run build && SEED_SAMPLE=1 DB_PATH=:memory: npm start

# Accuracy on synthetic + tricky sets, and load test (writes bench-results/)
eval:
	npm run eval

bench:
	npm run bench:load

clean:
	rm -rf dist
