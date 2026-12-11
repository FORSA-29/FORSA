# Phase 3.2 — Modèles Django et migrations (MS2 Catalogue)

> Périmètre strict : modèles + migrations uniquement. Aucun endpoint, aucune
> authentification, aucun RabbitMQ, aucune logique métier. Le service Node
> d'origine (`services/ms2-catalogue/`) n'a pas été modifié.

---

## 1. Résultat de la phase

| Vérification | Résultat |
|---|---|
| Tables métier recréées | 5 / 5 (`categories`, `shop_snapshots`, `offers`, `offer_photos`, `stock_movements`) |
| Types d'enums PostgreSQL natifs | 4 / 4 (`ShopStatus`, `ProductType`, `OfferStatus`, `MovementType`) |
| Colonnes identiques au schéma Prisma | **0 différence** |
| Définitions d'index (colonnes, unicité, méthode) | **0 différence** |
| Définitions de contraintes PK / FK (colonnes, cible, `ON DELETE`, `ON UPDATE`) | **0 différence** |
| Index uniques (y compris la clé d'idempotence) | **0 différence** |
| Index | **20 présents des deux côtés, 0 en trop, 0 manquant** |
| Contraintes nommées | **9 des deux côtés, 0 en trop, 0 manquant** |
| Tests | **84 tests, 0 échec** (`manage.py test`) |
| Migrations en attente | **aucune** (`makemigrations --check` → `No changes detected`) |

Le rapport de comparaison complet est généré dans
[`docs/schema-comparison.md`](schema-comparison.md).

---

## 2. Fichiers créés ou modifiés

### Champs techniques réutilisables

| Fichier | Rôle |
|---|---|
| `common/fields.py` | `TimestampField` → `timestamp(3)` et `PostgresEnumField` → type enum PostgreSQL natif. |
| `common/identifiers.py` | `generate_uuid()` : UUID v4 sous forme de chaîne, généré côté application comme `@default(uuid())` de Prisma. |
| `common/migrations/0001_create_enums.py` | `CREATE TYPE ... AS ENUM` pour les 4 enums, avant toute table. |
| `common/migrations/0002_prisma_indexes.py` | Supprime les index techniques `*_like` de Django, rétablit les noms d'index Prisma et transforme les contraintes uniques en index uniques. |

### Modèles

| Fichier | Modèles |
|---|---|
| `shops/models.py` | `ShopSnapshot`, `ShopStatus` |
| `catalogue/models.py` | `Category`, `Offer`, `OfferPhoto`, `ProductType`, `OfferStatus` |
| `inventory/models.py` | `StockMovement`, `MovementType` |

### Migrations

| Fichier | Contenu |
|---|---|
| `shops/migrations/0001_initial.py` | Table `shop_snapshots` (dépend de `common.0001`). |
| `catalogue/migrations/0001_initial.py` | Tables `categories`, `offers`, `offer_photos` et index. |
| `catalogue/migrations/0002_prisma_foreign_keys.py` | FK `offers → categories`, `offers → shop_snapshots`, `offer_photos → offers` avec les actions Prisma. |
| `inventory/migrations/0001_initial.py` | Table `stock_movements`, index et clé d'idempotence. |
| `inventory/migrations/0002_prisma_foreign_keys.py` | FK `stock_movements → offers` (`RESTRICT`, `ON UPDATE CASCADE`). |

### Vérification et tests

| Fichier | Rôle |
|---|---|
| `scripts/schema_compare.py` | Introspection des deux bases PostgreSQL et comparaison colonnes / index / contraintes. |
| `tests/test_models.py` | Tests de schéma, valeurs par défaut, contraintes, suppressions, types PostgreSQL. |
| `docs/schema-comparison.md` | Sortie datée de la comparaison. |

---

## 3. Correspondance Prisma → Django

| Prisma | PostgreSQL créé par Prisma | Django | PostgreSQL créé par Django |
|---|---|---|---|
| `String @id @default(uuid())` | `TEXT PRIMARY KEY` | `TextField(primary_key=True, default=generate_uuid)` | `text PRIMARY KEY` |
| `String` | `TEXT` | `TextField` | `text` |
| `Int` | `INTEGER` | `IntegerField` | `integer` |
| `Float` | `DOUBLE PRECISION` | `FloatField` | `double precision` |
| `Decimal @db.Decimal(10,2)` | `DECIMAL(10,2)` | `DecimalField(max_digits=10, decimal_places=2)` | `numeric(10,2)` |
| `Boolean` | `BOOLEAN` | `BooleanField` | `boolean` |
| `DateTime` | `TIMESTAMP(3)` | `TimestampField` (custom) | `timestamp(3)` |
| `enum` | `CREATE TYPE ... AS ENUM` | `PostgresEnumField` (custom) + `TextChoices` | type enum natif |
| `@default(now())` | `DEFAULT CURRENT_TIMESTAMP` | `default=timezone.now, db_default=RawSQL("CURRENT_TIMESTAMP", [])` | `DEFAULT CURRENT_TIMESTAMP` |
| `@updatedAt` | colonne `NOT NULL` sans défaut, remplie par l'application | `auto_now=True` | colonne `NOT NULL` sans défaut |
| `@relation(..., onDelete: Restrict)` | `ON DELETE RESTRICT ON UPDATE CASCADE` | `ForeignKey(..., db_constraint=False, on_delete=RESTRICT)` + migration SQL | contrainte FK identique |
| `@relation(..., onDelete: Cascade)` | `ON DELETE CASCADE ON UPDATE CASCADE` | `ForeignKey(..., db_constraint=False, on_delete=CASCADE)` + migration SQL | contrainte FK identique |
| `@@unique([a, b])` | `CREATE UNIQUE INDEX` | `UniqueConstraint` puis conversion SQL | index unique de même nom |

---

## 4. Décisions techniques et justification

### 4.1 Identifiants en `TEXT`, pas en `uuid`

Prisma a généré `id TEXT`, pas le type PostgreSQL `uuid`. Utiliser
`UUIDField` aurait produit `uuid` et cassé la comparaison. On conserve donc
`TextField` et on génère l'UUID en Python (`generate_uuid`), exactement comme
Prisma le fait côté application.

`shop_snapshots.id` n'a **aucun défaut** : l'identifiant vient de MS1, qui peut
fournir une valeur opaque (`shop-123-abc` dans les tests Node), pas
nécessairement un UUID.

### 4.2 Enums natifs PostgreSQL

Django n'offre pas de champ enum natif : `TextChoices` crée seulement un
`varchar` + `CHECK`. Pour préserver le schéma Prisma, `PostgresEnumField`
surcharge `db_type()` et renvoie le nom du type (`"OfferStatus"`, etc.). Les
types sont créés par `common/0001_create_enums.py`.

Conséquences :

- les valeurs autorisées sont garanties par PostgreSQL lui-même ;
- une valeur invalide lève `DataError` (erreur de conversion d'entrée), pas
  `IntegrityError` ; les tests ont été adaptés ;
- `TextChoices` reste utilisé pour la lisibilité, les choix de formulaires et
  l'API future.

### 4.3 Horodatages `timestamp(3)` et `USE_TZ`

Django, avec `USE_TZ = True`, créerait `timestamptz`. Le schéma Prisma utilise
`timestamp(3)` **sans fuseau**. `TimestampField` rétablit le type exact.

Django continue de manipuler des `datetime` conscients du fuseau (UTC) : la
conversion aller/retour reste cohérente, et les règles métier restent exprimées
en `Africa/Algiers` dans les couches supérieures. Aucun `timestamptz` n'est créé.

### 4.4 Clés étrangères

Django applique `on_delete` en Python et génère de simples contraintes
`NO ACTION`. Pour retrouver le comportement Prisma au niveau PostgreSQL, les
FK sont déclarées avec `db_constraint=False`, puis les vraies contraintes sont
créées en SQL :

- `offers.category_id → categories.id` : `RESTRICT` / `ON UPDATE CASCADE` ;
- `offers.shop_id → shop_snapshots.id` : `RESTRICT` / `ON UPDATE CASCADE` ;
- `offer_photos.offer_id → offers.id` : `CASCADE` / `ON UPDATE CASCADE` ;
- `stock_movements.offer_id → offers.id` : `RESTRICT` / `ON UPDATE CASCADE`.

Cela garantit qu'une suppression directe en SQL (hors ORM) respecte aussi les
règles d'intégrité.

### 4.5 Index et contraintes uniques

Django ajoute automatiquement un index `text_pattern_ops` (`..._like`) pour
chaque clé primaire `TEXT`. Prisma n'en a aucun. Ces index sont supprimés.

De plus, Django limite les noms d'index à 30 caractères (compatibilité Oracle),
alors que Prisma utilise :

- `stock_movements_reservation_id_idx` (34 caractères) ;
- `stock_movements_movement_type_idx` (33 caractères).

Les index sont d'abord créés avec des noms courts, puis renommés en SQL.

Enfin, Prisma a créé `categories_slug_key` et
`stock_movements_reservation_id_movement_type_key` comme **index uniques**.
Django les crée comme contraintes uniques. La migration les convertit en index
uniques de même nom : les données sont protégées de façon identique, et
`pg_indexes` / `pg_constraint` correspondent exactement.

### 4.6 Nullabilité et valeurs par défaut

Toutes les colonnes nullables, les valeurs par défaut et les précisions
(`numeric(10,2)`, `timestamp(3)`) proviennent du fichier
`prisma/migrations/20261120000000_init_ms2_catalogue/migration.sql`, pas
d'approximations. Les tests vérifient aussi les défauts **au niveau base**
(insertion SQL brute sans `status`, `sort_order`, `created_at`).

---

## 5. Commandes exécutées (Windows / PowerShell)

### 5.1 PostgreSQL local de validation

Aucun PostgreSQL ni Docker n'était installé sur la machine. Les binaires
PostgreSQL 16.16 ont été extraits dans `C:\Users\Informatics\Dev\tools\`
(hors dépôt Git), puis :

```powershell
$pg = "C:\Users\Informatics\Dev\tools\pgsql\bin"
$data = "C:\Users\Informatics\Dev\tools\pgdata"

& "$pg\initdb.exe" -D $data -U postgres -A trust -E UTF8 --locale=C
& "$pg\pg_ctl.exe" -D $data -l "C:\Users\Informatics\Dev\tools\pg.log" `
    -o "-p 5433 -c timezone=UTC" start

& "$pg\createdb.exe" -h 127.0.0.1 -p 5433 -U postgres ms2_catalogue_django
& "$pg\createdb.exe" -h 127.0.0.1 -p 5433 -U postgres ms2_prisma_reference
```

La base `ms2_prisma_reference` a été créée en rejouant **le fichier SQL Prisma
d'origine** (jamais l'inverse) :

```powershell
& "$pg\psql.exe" -h 127.0.0.1 -p 5433 -U postgres -d ms2_prisma_reference `
  -v ON_ERROR_STOP=1 `
  -f "..\ms2-catalogue\prisma\migrations\20261120000000_init_ms2_catalogue\migration.sql"
```

### 5.2 Application des migrations Django

```powershell
Set-Location "C:\Users\Informatics\Dev\FORSA\services\ms2-catalogue-django"

# Repartir d'une base vierge (jamais la base Prisma)
& "$pg\dropdb.exe" -h 127.0.0.1 -p 5433 -U postgres --if-exists ms2_catalogue_django
& "$pg\createdb.exe" -h 127.0.0.1 -p 5433 -U postgres ms2_catalogue_django

.\.venv\Scripts\python.exe manage.py migrate --noinput
.\.venv\Scripts\python.exe manage.py showmigrations common shops catalogue inventory
```

Résultat observé :

```text
common      [X] 0001_create_enums
common      [X] 0002_prisma_indexes
shops       [X] 0001_initial
catalogue   [X] 0001_initial
catalogue   [X] 0002_prisma_foreign_keys
inventory   [X] 0001_initial
inventory   [X] 0002_prisma_foreign_keys
```

### 5.3 Tests

```powershell
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run
.\.venv\Scripts\python.exe manage.py test
```

Résultats :

```text
System check identified no issues (0 silenced).
No changes detected
Ran 84 tests in 0.430s
OK
```

### 5.4 Comparaison de schéma

```powershell
.\.venv\Scripts\python.exe scripts\schema_compare.py
```

Extrait :

```text
## Summary

- Column differences: 0
- Index definition differences: 0
- Constraint definition differences (PK + FK): 0
- Unique index differences: 0

Result: SCHEMAS MATCH
```

Le script ne se contente pas de compter les objets : il compare les
**définitions** produites par PostgreSQL.

- **Index** : `pg_get_indexdef` (colonnes, `UNIQUE`, méthode `btree`, prédicat),
  `indisunique`, `indisprimary`, ainsi que la liste ordonnée des colonnes.
- **Clés primaires** : colonnes listées par `conkey` et définition
  `PRIMARY KEY (...)`.
- **Clés étrangères** : colonnes locales, table et colonnes référencées,
  `confdeltype` (`ON DELETE`), `confupdtype` (`ON UPDATE`) et définition
  canonique `pg_get_constraintdef`.
- **Contraintes uniques** : section dédiée (`contype = 'u'`) ; résultat :
  aucune des deux côtés, car les `@unique` Prisma sont des index uniques.
- **Index uniques** : `categories_slug_key` et
  `stock_movements_reservation_id_movement_type_key` comparés colonne par
  colonne, avec leur définition complète.

Résultat des FK :

```text
offer_photos_offer_id_fkey  offer_id  offers(id)         ON DELETE CASCADE   ON UPDATE CASCADE  same
offers_category_id_fkey     category_id categories(id)   ON DELETE RESTRICT  ON UPDATE CASCADE  same
offers_shop_id_fkey         shop_id   shop_snapshots(id) ON DELETE RESTRICT  ON UPDATE CASCADE  same
stock_movements_offer_id_fkey offer_id offers(id)        ON DELETE RESTRICT  ON UPDATE CASCADE  same
```

---

## 6. Ce que les tests couvrent

`tests/test_models.py` vérifie :

1. **Noms de tables et de colonnes** identiques à Prisma, y compris `shop_id`,
   `category_id`, `offer_id`.
2. **Identifiants** : UUID v4 en chaîne pour les tables Prisma ; identifiant
   externe opaque conservé pour `shop_snapshots`.
3. **Valeurs par défaut** : `DRAFT`, `quantity_available = 1`,
   `same_day_expiry = false`, `ACTIVE`, `average_rating = 0`, etc.
4. **Défauts réellement en base** : insertion SQL brute sans `status` ni
   `created_at`, puis lecture des valeurs remplies par PostgreSQL.
5. **Précision décimale** : `10.999` devient `11.00` avec `numeric(10,2)`.
6. **Unicité** : `categories.slug` et
   `(reservation_id, movement_type)`.
7. **Enums** : une valeur invalide est refusée par PostgreSQL (`DataError`).
8. **Suppressions** : `CASCADE` sur les photos, `RESTRICT` sur catégorie,
   boutique et mouvements de stock.
9. **Index** : présence des index Prisma, y compris les noms longs, et de
   l'index unique d'idempotence.
10. **Types PostgreSQL** : colonnes enum en `USER-DEFINED` et horodatages en
    `timestamp without time zone` avec précision 3.

---

## 7. Limites et points à assumer à l'oral

- **Champs custom** : Django ne gère pas nativement les enums PostgreSQL ni
  `timestamp(3)`. `common/fields.py` isole cette adaptation ; le reste du code
  utilise l'ORM normalement.
- **Migrations SQL** : `0001_create_enums`, `0002_prisma_indexes` et les
  migrations de FK contiennent du SQL PostgreSQL. Elles sont volontairement
  limitées à PostgreSQL et ignorées sur SQLite.
- **Tables Django** : `django_migrations`, `auth_*` et `django_content_type`
  existent dans la base Django mais ne font pas partie du domaine MS2 ; elles
  sont exclues de la comparaison. En production, on peut les conserver (elles
  servent à l'administration et aux migrations) sans impact sur le contrat MS2.
- **Pas de migration de données** : la base Prisma reste intacte comme
  référence et rollback. Le transfert des données existantes sera un script
  contrôlé ultérieur (Option A validée).
- **Pas de commit** : tout reste non commité sur `feature/ms2-catalogue` en
  attente de validation de la phase.

---

## 8. Questions probables du professeur (et réponses courtes)

1. **Pourquoi ne pas avoir utilisé `UUIDField` ?**
   Parce que Prisma a créé `TEXT`, pas `uuid`. Le contrat inclut le schéma
   physique, pas seulement le modèle conceptuel.

2. **Pourquoi les enums ne sont-ils pas des `TextChoices` seuls ?**
   `TextChoices` ne crée qu'un `varchar` + `CHECK`. Ici on veut le type enum
   natif PostgreSQL, comme Prisma, pour que la base elle-même refuse toute
   valeur inconnue.

3. **Pourquoi `timestamp(3)` et pas `timestamptz` ?**
   Le schéma Prisma utilise `TIMESTAMP(3)`. `USE_TZ` reste activé pour Django,
   mais le type stocké est identique à l'original ; la conversion UTC est gérée
   par Django.

4. **Pourquoi `db_constraint=False` sur les FK ?**
   Django exécute `on_delete` en Python et ne peut pas exprimer
   `ON UPDATE CASCADE`. On crée donc les contraintes en SQL pour obtenir
   exactement `RESTRICT` / `CASCADE` / `ON UPDATE CASCADE`.

5. **Pourquoi supprimer des index créés par Django ?**
   Django ajoute des index `text_pattern_ops` sur les PK `TEXT`, absents du
   schéma Prisma. Les garder aurait fait diverger le schéma et ajouté un coût
   d'écriture inutile.

6. **Pourquoi renommer les index de stock ?**
   Django limite les noms d'index à 30 caractères ; Prisma utilisait les noms
   complets. On crée avec un nom court puis on renomme en SQL.

7. **Comment savez-vous que le schéma est identique ?**
   Deux bases PostgreSQL réelles : l'une créée par le SQL Prisma, l'autre par
   les migrations Django. `scripts/schema_compare.py` interroge
   `information_schema` et `pg_indexes` : 0 différence de colonne, 20 index et
   9 contraintes des deux côtés.

8. **Que se passe-t-il si on supprime une offre avec des photos ?**
   Les photos sont supprimées (`CASCADE`). Si des mouvements de stock
   existent, la suppression est refusée (`RESTRICT`), comme dans le service
   Node.

9. **L'idempotence du stock est-elle conservée ?**
   Oui : l'index unique `(reservation_id, movement_type)` existe avec le nom
   Prisma. Deux `RESERVE` pour la même réservation échouent ; un `RESERVE` puis
   un `RELEASE` restent possibles ; les ajustements sans réservation restent
   multiples (NULL distincts en PostgreSQL).

10. **Pourquoi ne pas avoir migré les données maintenant ?**
    La phase 3.2 est limitée aux modèles et migrations. La base Prisma reste la
    référence ; le transfert sera un script séparé et contrôlé.

---

## 9. Prochaine étape

Phase 3.3 : endpoints DRF (lecture catalogue, détail offre, création /
modification / suppression d'offre), en conservant les chemins, les enveloppes
`{data}` / `{data, pagination}` / `{error:{code,message,details?}}`, les codes
HTTP et les règles de validation du service Node.
