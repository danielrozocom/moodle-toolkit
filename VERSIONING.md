# Reglas de Versionado y Actualización de Moodle Toolkit

> [!IMPORTANT]
> **REGLA OBLIGATORIA:** En **cada cambio, corrección o mejora** que se aplique en `moodle-toolkit.user.js`, se **DEBE incrementar la versión** en la cabecera del script (`// @version X.X`).

---

## ¿Por qué es obligatorio?

Los gestores de userscripts del navegador (**Tampermonkey**, **Violentmonkey**, **Greasemonkey**) utilizan la directiva `@version` junto con `@updateURL` y `@downloadURL` para determinar si existe una nueva versión disponible.

1. Si se modifica el código pero la versión permanece igual:
   - Tampermonkey/Violentmonkey **no detecta cambios**.
   - El usuario no recibe la actualización automática en su navegador.
   - El usuario experimentará errores antiguos ya corregidos en el repositorio.

2. Al subir la versión (por ejemplo de `7.7` a `7.8`):
   - El gestor de scripts detecta el incremento inmediatamente al comprobar actualizaciones.
   - La nueva versión se descarga e instala automáticamente con un clic.

---

## Formato de Versionado

En la cabecera de `moodle-toolkit.user.js`:

```javascript
// ==UserScript==
// @name        Moodle Toolkit (Encuestas / Moodle / SCORM / Quiz)
// @namespace   http://tampermonkey.net/
// @version     7.8
// ...
```

- **Incrementos menores / correcciones de bugs:** `7.7` → `7.8` → `7.9`
- **Nuevas características o módulos:** `7.9` → `8.0`

---

## Checklist al modificar el código

- [ ] Realizar los cambios de código necesarios en `moodle-toolkit.user.js`.
- [ ] Validar la sintaxis con `node --check moodle-toolkit.user.js`.
- [ ] **Incrementar `@version` en la línea 4** de `moodle-toolkit.user.js`.
- [ ] Informar la nueva versión en la respuesta y en los mensajes de commit.
