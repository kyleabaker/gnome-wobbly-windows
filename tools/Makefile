# Makefile for GNOME Wobbly Windows Extension
#
# Usage:
#   make -f tools/Makefile          # Builds the zip package (default)
#   make -f tools/Makefile install  # Builds and installs the extension
#
# Note: This Makefile expects to be run from the project root directory.

SHELL := /bin/bash
.ONESHELL:
.DELETE_ON_ERROR:
MAKEFLAGS += --warn-undefined-variables
MAKEFLAGS += --no-builtin-rules

# ---------------------------
# Configuration
# ---------------------------

# Commands
NPM := npm
JQ := jq
GLIB_COMPILE_SCHEMAS := glib-compile-schemas
ZIP := zip
GNOME_EXTENSIONS := gnome-extensions

# Files and Directories
METADATA := metadata.json
DIST_DIR := ./dist
SCHEMAS_DIR := schemas
DIST_FILES := schemas src extension.js LICENSE metadata.json prefs.js

# Colors for logging
BLUE := \033[1;34m
YELLOW := \033[1;33m
RED := \033[1;31m
NC := \033[0m

# Helper functions
define log_info
    echo -e "$(BLUE)[INFO]$(NC) $1"
endef

define log_warn
    echo -e "$(YELLOW)[WARN]$(NC) $1"
endef

define log_error
    echo -e "$(RED)[ERROR]$(NC) $1"
endef

# Strict UUID validation pattern (prevents shell/option/path injection)
UUID_REGEX := ^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$$

define read_valid_uuid
	uuid="$$($(JQ) -r '.uuid // empty' "$(METADATA)")"
	if [[ ! "$$uuid" =~ $(UUID_REGEX) ]]; then
		$(call log_error,Invalid extension UUID in $(METADATA))
		exit 1
	fi
endef

# ---------------------------
# Targets
# ---------------------------

.PHONY: all check clean format lint test integration schemas build package zip install

all: zip

# Check required build commands and validate extension metadata
check:
	@for cmd in $(NPM) $(JQ) $(GLIB_COMPILE_SCHEMAS) $(ZIP); do \
		command -v $$cmd >/dev/null 2>&1 || { $(call log_error,$$cmd is required but not installed.); exit 1; }; \
	done
	$(read_valid_uuid)

# Clean dist folder
clean:
	@$(call log_info,Clearing dist folder...)
	rm -rf "$(DIST_DIR)"

# Format code
format: check
	@$(call log_info,Formatting code...)
	$(NPM) run format

# Lint and check formatting
lint: check
	@$(call log_info,Checking formatting...)
	$(NPM) run format:check
	@$(call log_info,Running lint...)
	$(NPM) run lint

# Run unit and fuzz tests
test: lint
	@$(call log_info,Running tests...)
	$(NPM) test
	$(NPM) run test:fuzz

# Run GJS and headless GNOME Shell compositor integration tests
integration: schemas
	@$(call log_info,Running GJS and GNOME Shell compositor integration tests...)
	$(NPM) run test:integration

# Compile schemas
schemas: check
	@if [ -d "$(SCHEMAS_DIR)" ]; then \
		$(call log_info,Compiling schemas...); \
		$(GLIB_COMPILE_SCHEMAS) --strict "$(SCHEMAS_DIR)/"; \
	fi

# Prepare dist folder (packaging only)
build: clean schemas
	@$(call log_info,Preparing dist folder...)
	mkdir -p "$(DIST_DIR)"
	@for path in $(DIST_FILES); do \
		if [ -e "$$path" ]; then \
			cp -r "$$path" "$(DIST_DIR)/$$path"; \
			$(call log_info,Copied $$path to $(DIST_DIR)/$$path); \
		else \
			$(call log_warn,$$path does not exist, skipping.); \
		fi \
	done

# Create zip package without re-running lint/test (used by CI after check steps)
package: build
	@$(call log_info,Creating zip package...)
	$(read_valid_uuid)
	zipname="$${uuid}.zip"
	(cd "$(DIST_DIR)" && rm -f schemas/gschemas.compiled && $(ZIP) -r "./$${zipname}" . -x "*.compiled" >/dev/null)
	$(call log_info,Packaged as: $(DIST_DIR)/$${zipname})

# Full local verification and zip package
zip: test package

# Install and enable extension
install: zip
	@command -v $(GNOME_EXTENSIONS) >/dev/null 2>&1 || { $(call log_error,$(GNOME_EXTENSIONS) is required but not installed.); exit 1; }
	$(read_valid_uuid)
	zip_path="$(DIST_DIR)/$${uuid}.zip"
	$(call log_info,Installing GNOME extension...)
	$(GNOME_EXTENSIONS) install --force "$$zip_path"
	$(call log_info,Enabling GNOME extension...)
	$(GNOME_EXTENSIONS) enable "$$uuid"
	$(call log_info,Build and install complete. Please log out and log back in to reload GNOME Shell.)
