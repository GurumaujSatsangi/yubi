# One-command targets. `make run` needs only Docker; no API key (the LLM defaults to the offline mock).
IMAGE ?= voice-compliance-firewall

.PHONY: run build test typecheck local clean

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

clean:
	rm -rf dist
