# Vérification du correctif MS3 `resolveEffectiveRole` — 2026-12-09

> Vérification du message MS3 : « MS3 Node + @forsa/common corrigé au commit
> `8dabcfa`, tests Node 11/11 ».
> Dépôt vérifié : `Lydia-Mokrani/FORSA`, branche `feat/ms3-event-contract`
> (commit `0473daa`, équivalent local du correctif annoncé).

## 1. Ce qui est confirmé

- `docs/auth-contract.md` **existe bien** sur `feature/ms1-accounts`
  (commit `f01dd80`, version 1.1) et sur `origin/feature/ms1-accounts`.
  MS3 a probablement regardé `mse4` / `develop`, où la version Django de MS1
  n’est pas encore mergée.
- Le correctif `resolveEffectiveRole()` est bien présent dans
  `packages/common/src/auth/index.ts` sur `origin/feat/ms3-event-contract`
  (commit `0473daa`, même logique que le `8dabcfa` annoncé).
- `requireAuth` normalise bien `req.user.role` avec le rôle effectif avant
  `requireRole(...)`.
- Le cas `{ role: "CUSTOMER", roles: ["CUSTOMER","MERCHANT"], mode: "merchant" }`
  donne bien `MERCHANT`.
- Le cas `{ mode: "customer", roles: ["CUSTOMER", "MERCHANT"] }` donne bien
  `CUSTOMER`.

## 2. Régression critique : les tokens ADMIN sont rejetés

Le correctif ne gère pas le cas réel des administrateurs MS1.

Jeton admin réel (`admin@forsa.dz`) décodé :

```json
{
  "roles": ["ADMIN"],
  "mode": "customer",
  "role": "ADMIN"
}
```

Or `resolveEffectiveRole()` fait :

```ts
if (mode === 'customer') {
  if (roles && !roles.includes('CUSTOMER') && payload.role !== 'CUSTOMER') {
    throw new Error('mode=customer without CUSTOMER role');
  }
  return 'CUSTOMER';
}
```

Avec `roles = ["ADMIN"]`, `roles.includes('CUSTOMER')` est faux et
`payload.role !== 'CUSTOMER'`, donc la fonction **lève une exception**.
`requireAuth` la transforme en `401 Unauthorized` : toutes les routes
`requireRole('ADMIN')` de MS3 deviennent inaccessibles pour l’admin.

## 3. Correctif recommandé

Traiter `ADMIN` en priorité, avant le mode :

```ts
export function resolveEffectiveRole(payload: UserPayload): UserRole {
  const roles = Array.isArray(payload.roles) ? payload.roles : undefined;
  const mode = typeof payload.mode === 'string' ? payload.mode.toLowerCase() : undefined;

  // Un admin reste admin quel que soit son mode de navigation.
  if (roles?.includes('ADMIN') || payload.role === 'ADMIN') {
    return 'ADMIN';
  }

  if (mode === 'merchant') {
    if (roles ? roles.includes('MERCHANT') : payload.role === 'MERCHANT') return 'MERCHANT';
    throw new Error('mode=merchant without MERCHANT role');
  }
  if (mode === 'customer') {
    if (roles && !roles.includes('CUSTOMER') && payload.role !== 'CUSTOMER') {
      throw new Error('mode=customer without CUSTOMER role');
    }
    return 'CUSTOMER';
  }
  if (mode === 'admin') return 'ADMIN';

  if (roles) {
    if (roles.length === 1 && roles[0] === 'CUSTOMER' && (!payload.role || payload.role === 'CUSTOMER')) {
      return 'CUSTOMER';
    }
    throw new Error('roles array without mode claim');
  }
  return payload.role;
}
```

Tests à ajouter :

```ts
expect(resolveEffectiveRole({ role: 'ADMIN', roles: ['ADMIN'], mode: 'customer' }))
  .toBe('ADMIN');

expect(resolveEffectiveRole({ role: 'CUSTOMER', roles: ['CUSTOMER', 'MERCHANT'], mode: 'merchant' }))
  .toBe('MERCHANT');

expect(resolveEffectiveRole({ role: 'CUSTOMER', roles: ['CUSTOMER', 'MERCHANT'], mode: 'customer' }))
  .toBe('CUSTOMER');
```

## 4. Remarque sur le commentaire du code

Le commentaire actuel dit :

```ts
role: UserRole; // legacy primary role (roles[0]) — NOT the active mode
```

Ce n’est plus vrai pour le MS1 Django : `role` vaut désormais le rôle actif
(`MERCHANT` en mode merchant, `ADMIN` pour un admin, sinon `CUSTOMER`).
`resolveEffectiveRole()` reste utile comme défense en profondeur, mais le
commentaire doit être mis à jour pour éviter de futurs malentendus.

## 5. Ce qui n’a pas pu être vérifié

- Le commit exact `8dabcfa` n’est pas présent dans ce dépôt distant
  (`git cat-file -t 8dabcfa` → objet inconnu). Le correctif équivalent présent
  ici est `0473daa` sur `origin/feat/ms3-event-contract`.
- Les « tests Node 11/11 » n’ont pas été rejoués ici (pas de `node_modules`
  installés sur cette branche dans l’environnement courant). Le code a été
  vérifié statiquement.
