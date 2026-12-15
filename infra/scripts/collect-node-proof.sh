#!/usr/bin/env bash
# ==============================================================================
# FORSA (WAMS) — Collecte de preuves pour UN nœud du cluster multi-serveurs.
# À exécuter sur chaque machine (S0, S1, S2, S3, S4, S5).
#
#   ./infra/scripts/collect-node-proof.sh [dossier-de-sortie]
#
# Produit : <sortie>/proof-<hostname>-<UTC>.txt
# ==============================================================================
set -u

OUT_DIR="${1:-docs/preuves}"
mkdir -p "$OUT_DIR"

HOST="$(hostname 2>/dev/null || echo unknown-host)"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/proof-${HOST}-${TS}.txt"

section() {
    printf '\n==================== %s ====================\n' "$1"
}

json_or_raw() {
    # Affiche du JSON lisible si python3 est disponible, sinon brut.
    if command -v python3 >/dev/null 2>&1; then
        python3 -m json.tool 2>/dev/null || cat
    else
        cat
    fi
}

{
    echo "FORSA — PREUVE DE DÉPLOIEMENT MULTI-SERVEURS"
    echo "hostname      : $HOST"
    echo "generated_utc : $TS"
    echo "kernel        : $(uname -srm 2>/dev/null || echo unknown)"

    section "ADRESSE(S) IP"
    (ip -4 -o addr show 2>/dev/null || ifconfig 2>/dev/null || echo "ip/ifconfig indisponible")

    section "VERSION DOCKER"
    docker version --format 'client={{.Client.Version}} server={{.Server.Version}}' 2>&1 || true

    section "CONTENEURS EN COURS (preuve : uniquement les services de CE nœud)"
    docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' 2>&1 || true

    section "RÉSEAU forsa-network"
    docker network inspect forsa-network \
        --format '{{.Name}} driver={{.Driver}} id={{.Id}}' 2>&1 || true

    section "PORTS EN ÉCOUTE"
    (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null || echo "ss/netstat indisponible")

    section "SONDES HTTP LOCALES"
    for port in 3001 3002 3003 3005 8081; do
        if command -v curl >/dev/null 2>&1; then
            code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 "http://127.0.0.1:${port}/health" 2>/dev/null || true)"
            [ -z "$code" ] && code="000"
            printf '127.0.0.1:%s/health -> %s\n' "$port" "$code"
        fi
    done

    section "SONDE CONSUL (si l'agent est joignable depuis ce nœud)"
    if command -v curl >/dev/null 2>&1; then
        CONSUL_URL="${CONSUL_URL:-http://127.0.0.1:8500}"
        curl -s --max-time 5 "${CONSUL_URL}/v1/catalog/services" | json_or_raw || true
    fi

    section "COMMIT DÉPLOYÉ"
    if git -C "$(dirname "$0")/../.." rev-parse HEAD >/dev/null 2>&1; then
        git -C "$(dirname "$0")/../.." log -1 --oneline
    else
        echo "dépôt git non détecté à cet emplacement"
    fi
} >"$OUT" 2>&1

echo "Preuve écrite : $OUT"
echo "Ajoute une capture d'écran de : hostname + ip -4 addr + docker ps"
