// ==UserScript==
// @name        Moodle Toolkit (Encuestas / Moodle / SCORM / Quiz)
// @namespace   http://tampermonkey.net/
// @version     8.2
// @description Herramientas inteligentes y adaptativas para Moodle (Virtual) y BanWeb (Tierra): Encuestas, SCORM, Auto-avance, Asistente de Quizzes/Exámenes, Simulador de Notas, Copiador y Descargador de MP3.
// @author      Daniel Josue Rozo Vargas - www.danielrozo.com
// @icon        https://moodle.org/favicon.ico
// @match       https://virtual.unipiloto.edu.co/*
// @match       https://tierra.unipiloto.edu.co/*
// @grant       none
// @run-at      document-idle
// @updateURL   https://raw.githubusercontent.com/danielrozocom/moodle-toolkit/main/moodle-toolkit.user.js
// @downloadURL https://raw.githubusercontent.com/danielrozocom/moodle-toolkit/main/moodle-toolkit.user.js
// ==/UserScript==

(function () {
    'use strict';

    if (window.top !== window.self && !window.location.href.includes('player.php') && !window.location.href.includes('bvsktess')) {
        return;
    }

    // Descartar inmediatamente si se trata de un documento estático, visor nativo (PDF) o descarga
    const isStandaloneMediaOrDocument = () => {
        try {
            if (document.contentType && !document.contentType.includes('html') && !document.contentType.includes('xml')) {
                return true;
            }
            const cleanUrl = window.location.href.split('?')[0].split('#')[0].toLowerCase();
            if (/\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|tar|gz|mp4|webm|mkv|avi|mov|mp3|wav|ogg|m4a|png|jpe?g|gif|webp|svg|ico)$/i.test(cleanUrl)) {
                return true;
            }
            if (document.querySelector('embed[type="application/pdf"], embed#plugin, embed[name="plugin"], [type="application/pdf"]')) {
                return true;
            }
        } catch (e) { /* noop */ }
        return false;
    };

    if (isStandaloneMediaOrDocument()) {
        return;
    }

    // Rastrear el último enlace pulsado dentro de Moodle para preservar la URL de destino deseada
    document.addEventListener('click', (e) => {
        try {
            const a = e.target.closest('a[href]');
            if (a && a.href && a.href.includes('virtual.unipiloto.edu.co')) {
                const u = a.href;
                if (!u.includes('/login/') && !u.includes('logout.php') && !u.includes('javascript:') && !u.includes('#')) {
                    sessionStorage.setItem('moodle_toolkit_last_clicked_url', u);
                    sessionStorage.setItem('moodle_toolkit_last_clicked_time', String(Date.now()));
                }
            }
        } catch (e) { /* noop */ }
    }, true);

    // --- Guardia de sesión: redirige a login cuando no hay sesión o se cae en ?redirect=0 o enrol/index.php como invitado ---
    const SessionGuard = {
        loginUrl: 'https://virtual.unipiloto.edu.co/login/index.php',
        isMoodle() { return window.location.hostname.includes('virtual.unipiloto.edu.co'); },
        isLoginPage() { return window.location.pathname.includes('/login/'); },

        isLoggedIn() {
            // Un usuario con sesión real SIEMPRE tiene enlace de cerrar sesión (logout.php)
            if (document.querySelector('a[href*="/login/logout.php"], a[href*="logout.php"]')) {
                return true;
            }
            // Si la clase notloggedin está presente, NO hay sesión autenticada
            if (document.body && document.body.classList.contains('notloggedin')) {
                return false;
            }
            // Verificar configuración de Moodle en JS (M.cfg.userId)
            if (typeof window.M !== 'undefined' && window.M?.cfg && typeof window.M.cfg.userId !== 'undefined') {
                const uid = Number(window.M.cfg.userId);
                // 0: no logueado, 1: usuario invitado (guest)
                if (uid > 1) return true;
                if (uid === 0 || uid === 1) return false;
            }
            // Indicador de usuario invitado o visitante en el DOM
            if (document.querySelector('[data-userid="1"], [data-userid="0"]')) {
                return false;
            }
            // Si hay enlace de login explícito en la barra de usuario / logininfo, no está logueado
            if (document.querySelector('.logininfo a[href*="/login/index.php"], .usermenu a[href*="/login/index.php"], [data-action="login"]')) {
                return false;
            }
            // Menú de usuario con texto de invitado o acceder
            const userMenu = document.querySelector('.usermenu, #usernavigation');
            if (userMenu) {
                const text = userMenu.innerText.toLowerCase();
                if (text.includes('invitado') || text.includes('guest') || text.includes('acceder') || text.includes('log in') || text.includes('entrar')) {
                    return false;
                }
                return true;
            }
            return false;
        },

        hasRedirectZero() {
            if (!this.isMoodle() || this.isLoginPage()) return false;
            const path = window.location.pathname.replace(/\/+$/, '') || '/';
            const qs = window.location.search;
            return (path === '' || path === '/') && /[?&]redirect=0(?:&|$)/.test(qs);
        },

        getTargetUrl() {
            // 1. Revisar si el usuario cliqueó recientemente un enlace legítimo de Moodle (hace menos de 60 segundos)
            const lastClicked = sessionStorage.getItem('moodle_toolkit_last_clicked_url');
            const lastTime = parseInt(sessionStorage.getItem('moodle_toolkit_last_clicked_time') || '0', 10);
            const isRecent = (Date.now() - lastTime) < 60000;
            if (isRecent && lastClicked && !lastClicked.includes('/login/') && !lastClicked.includes('logout.php') && !lastClicked.includes('/enrol/index.php')) {
                return lastClicked;
            }

            // 2. Revisar si hay un enlace a login en la página que especifique wantsurl o returnurl
            const loginLink = document.querySelector('a[href*="/login/index.php"], a[href*="/login/"]');
            if (loginLink) {
                try {
                    const u = new URL(loginLink.href, window.location.href);
                    const w = u.searchParams.get('wantsurl') || u.searchParams.get('returnurl');
                    if (w && !w.includes('/enrol/index.php')) return w;
                } catch (e) { /* noop */ }
            }

            // 3. Si estamos en enrol/index.php y no tenemos un lastClicked previo, NO fijamos enrol/index.php
            // para permitir que el servidor Moodle aplique su $SESSION->wantsurl original (ej. mod/assign/view.php)
            if (window.location.pathname.includes('/enrol/index.php')) {
                return null;
            }

            // 4. En cualquier otra página protegida donde se haya perdido la sesión, usar la URL actual
            const currentUrl = window.location.href;
            if (!currentUrl.includes('/login/') && !currentUrl.includes('logout.php')) {
                return currentUrl;
            }

            return null;
        },

        checkSession() {
            if (!this.isMoodle() || this.isLoginPage() || isStandaloneMediaOrDocument()) return false;

            // Si está verificado como logueado con sesión real, no hay nada que hacer
            if (this.isLoggedIn()) return false;

            const path = window.location.pathname.replace(/\/+$/, '') || '/';
            const bodyText = (document.body && document.body.innerText) ? document.body.innerText.toLowerCase() : '';

            // Marcadores de sesión cerrada o usuario invitado
            const noSessionMarkers = [
                'no ha iniciado sesión', 'you are not logged in', 'not logged in',
                'sesión expirada', 'session expired', 'session timed out', 'sesión ha expirado',
                'debe iniciar sesión', 'you must be logged', 'login required',
                'no está usted autenticado', 'not authenticated',
                'usted no ha iniciado sesión', 'usted no se ha identificado', 'no se ha identificado',
                'usted está usando actualmente el acceso para invitados',
                'usted se ha identificado como invitado',
                'los invitados no pueden entrar a este curso', 'guests cannot access this course',
                'no puede matricularse en este curso como invitado',
                'para acceder a este curso debe matricularse'
            ];
            if (noSessionMarkers.some(m => bodyText.includes(m))) return true;

            // Si cayó en enrol/index.php sin sesión activa
            if (path.includes('/enrol/index.php')) {
                return true;
            }

            // Si cayó en la raíz con ?redirect=0
            if (this.hasRedirectZero()) {
                return true;
            }

            // Si hay enlace de login explícito en la interfaz y está en un área protegida (cursos, módulos, notas, etc.)
            const hasLoginAction = document.querySelector('.logininfo a[href*="/login/index.php"], .usermenu a[href*="/login/index.php"], [data-action="login"]') !== null;
            if (hasLoginAction) {
                const isProtectedArea = path.includes('/mod/') || path.includes('/course/') || path.includes('/user/') || path.includes('/grade/') || path.includes('/calendar/');
                if (isProtectedArea) return true;
            }

            return false;
        },

        redirect(targetUrl = null) {
            if (this.isLoginPage() || isStandaloneMediaOrDocument()) return;

            // Protección contra bucles de redirección (máximo 3 en 10 segundos)
            const now = Date.now();
            let history = [];
            try {
                history = JSON.parse(sessionStorage.getItem('moodle_toolkit_redirect_history') || '[]');
            } catch (e) { history = []; }
            const recent = history.filter(ts => (now - ts) < 10000);
            if (recent.length >= 3) {
                console.warn('⚡ Moodle Toolkit | Límite de redirecciones alcanzado para evitar bucle.');
                return;
            }
            recent.push(now);
            try { sessionStorage.setItem('moodle_toolkit_redirect_history', JSON.stringify(recent)); } catch (e) { /* noop */ }

            let dest = this.loginUrl;
            if (targetUrl) {
                try { sessionStorage.setItem('moodle_toolkit_target_after_login', targetUrl); } catch (e) { /* noop */ }
                try {
                    const u = new URL(this.loginUrl);
                    u.searchParams.set('wantsurl', targetUrl);
                    dest = u.toString();
                } catch (e) {
                    dest = `${this.loginUrl}?wantsurl=${encodeURIComponent(targetUrl)}`;
                }
            }

            try { window.location.replace(dest); } catch (e) { window.location.href = dest; }
        },

        handleLoginPage() {
            if (!this.isLoginPage()) return;

            const urlParams = new URLSearchParams(window.location.search);
            const wantsUrlFromParam = urlParams.get('wantsurl');
            let storedTarget = null;
            try { storedTarget = sessionStorage.getItem('moodle_toolkit_target_after_login'); } catch (e) { /* noop */ }
            const target = storedTarget || wantsUrlFromParam;

            if (target) {
                if (!storedTarget) {
                    try { sessionStorage.setItem('moodle_toolkit_target_after_login', target); } catch (e) { /* noop */ }
                }

                // Asegurar que el formulario de login tenga el campo wantsurl
                document.querySelectorAll('form').forEach(form => {
                    const action = form.getAttribute('action') || '';
                    if (action.includes('login') || form.id === 'login') {
                        let input = form.querySelector('input[name="wantsurl"]');
                        if (!input) {
                            input = document.createElement('input');
                            input.type = 'hidden';
                            input.name = 'wantsurl';
                            form.appendChild(input);
                        }
                        input.value = target;
                    }
                });

                // Si hay enlaces o botones de SSO (Office 365, Google, etc.), anexar el parámetro wantsurl
                document.querySelectorAll('a[href*="/auth/"], a[href*="login"]').forEach(link => {
                    try {
                        const u = new URL(link.href, window.location.href);
                        if (!u.searchParams.has('wantsurl')) {
                            u.searchParams.set('wantsurl', target);
                            link.href = u.toString();
                        }
                    } catch (e) { /* noop */ }
                });
            }
        },

        handlePostLoginRedirect() {
            if (!this.isMoodle() || this.isLoginPage()) return;
            if (!this.isLoggedIn()) return;

            let target = null;
            try { target = sessionStorage.getItem('moodle_toolkit_target_after_login'); } catch (e) { /* noop */ }
            if (!target) return;

            // Limpiar la clave almacenada para evitar cualquier bucle
            try { sessionStorage.removeItem('moodle_toolkit_target_after_login'); } catch (e) { /* noop */ }

            try {
                const targetObj = new URL(target, window.location.href);
                const currentObj = new URL(window.location.href);

                const isSamePage = (targetObj.origin === currentObj.origin) &&
                    (targetObj.pathname === currentObj.pathname) &&
                    (targetObj.search === currentObj.search);

                if (!isSamePage) {
                    console.log(`⚡ Moodle Toolkit | Sesión iniciada. Redirigiendo a la URL solicitada: ${target}`);
                    window.location.replace(target);
                }
            } catch (e) {
                if (window.location.href !== target) {
                    window.location.replace(target);
                }
            }
        },

        run() {
            if (!this.isMoodle()) return;

            if (this.isLoginPage()) {
                if (document.readyState === 'complete' || document.readyState === 'interactive') {
                    this.handleLoginPage();
                } else {
                    window.addEventListener('load', () => this.handleLoginPage());
                }
                return;
            }

            const doCheck = () => {
                this.handlePostLoginRedirect();
                if (this.checkSession()) {
                    this.redirect(this.getTargetUrl());
                }
            };

            doCheck();
            if (document.readyState !== 'complete') {
                window.addEventListener('load', () => setTimeout(doCheck, 150));
            }
        }
    };
    SessionGuard.run();

    const MoodleToolkit = (function () {

        const State = {
            originalTitle: document.title,
            timerActive: false
        };

        const GraderModule = {
            findBestRadio(radios, targetScore) {
                if (!radios || radios.length === 0) return null;
                if (radios.length === 1) return radios[0];

                const targetStr = String(targetScore);
                const targetNum = parseInt(targetScore, 10);

                // Mapeo cualitativo de palabras clave por nota
                const qualitativeKeywords = {
                    5: [/\b(excelente|totalmente de acuerdo|muy de acuerdo|siempre|muy satisfecho|completamente|óptimo)\b/i],
                    4: [/\b(bueno|de acuerdo|casi siempre|frecuentemente|satisfecho)\b/i],
                    3: [/\b(regular|neutral|ni de acuerdo ni en desacuerdo|a veces|indiferente|medio|aceptable)\b/i],
                    2: [/\b(malo|en desacuerdo|pocas veces|casi nunca|insatisfecho)\b/i],
                    1: [/\b(deficiente|muy malo|totalmente en desacuerdo|muy en desacuerdo|nunca|muy insatisfecho|pésimo)\b/i]
                };

                const getDetails = (radio) => {
                    let text = '';
                    // 1. Etiqueta explícita mediante for="id"
                    if (radio.id) {
                        try {
                            const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
                            if (lbl && lbl.innerText.trim()) text = lbl.innerText.trim();
                        } catch (e) { /* noop */ }
                    }
                    // 2. Etiqueta envolvente directa (<label><input ...> 1</label>)
                    if (!text) {
                        const parentLabel = radio.closest('label');
                        if (parentLabel && parentLabel.innerText.trim()) text = parentLabel.innerText.trim();
                    }
                    // 3. Contenedor de opción Moodle (.form-check-label)
                    if (!text) {
                        const formCheck = radio.closest('.form-check, .form-check-inline');
                        const lbl = formCheck?.querySelector('.form-check-label, label');
                        if (lbl && lbl.innerText.trim()) text = lbl.innerText.trim();
                    }
                    // 4. Texto hermano inmediato (ej. BanWeb: <input ...> 1<br>)
                    if (!text && radio.nextSibling && radio.nextSibling.textContent) {
                        const siblingText = radio.nextSibling.textContent.trim();
                        if (siblingText) text = siblingText;
                    }
                    // 5. Envoltorio específico mínimo (span.feedback_item_radio_label)
                    if (!text) {
                        const tightSpan = radio.closest('span.feedback_item_radio_label, span');
                        if (tightSpan && tightSpan.innerText.trim()) text = tightSpan.innerText.trim();
                    }

                    const rawVal = (radio.value || '').trim();
                    return {
                        radio,
                        value: rawVal,
                        text: text.replace(/\s+/g, ' ').trim()
                    };
                };

                const parsed = radios.map(getDetails);

                // 1. Coincidencia por etiqueta de la opción (ej. "5", "5.", "5 - Excelente")
                // Se prioriza la etiqueta limpia para evitar confundir IDs o números de pregunta
                const textExactMatch = parsed.find(p => p.text === targetStr);
                if (textExactMatch) return textExactMatch.radio;

                const textPrefixRegex = new RegExp('^' + targetStr + '(?:\\b|[\\.\\-\\:\\)\\s\\/])');
                const textPrefixMatch = parsed.find(p => textPrefixRegex.test(p.text));
                if (textPrefixMatch) return textPrefixMatch.radio;

                // 2. Coincidencia numérica en el atributo 'value' (valor directo o sufijo de puntuación, NUNCA prefijo)
                // En BanWeb las opciones son "5-1", "5-2", "5-5" donde el PRIMER número es la pregunta y el ÚLTIMO la nota.
                const valueMatch = parsed.find(p => {
                    if (p.value === targetStr) return true;
                    if (p.value.endsWith('-' + targetStr) || p.value.endsWith('_' + targetStr)) return true;
                    return false;
                });
                if (valueMatch) return valueMatch.radio;

                // 3. Coincidencia semántica / cualitativa por palabras clave
                const patterns = qualitativeKeywords[targetNum] || [];
                for (const pat of patterns) {
                    const kwMatch = parsed.find(p => pat.test(p.text) || pat.test(p.value));
                    if (kwMatch) return kwMatch.radio;
                }

                // 4. Orientación de escala posicional (ascendente 1..N vs descendente N..1)
                const firstText = (parsed[0].text + ' ' + parsed[0].value).toLowerCase();
                const lastText = (parsed[parsed.length - 1].text + ' ' + parsed[parsed.length - 1].value).toLowerCase();

                const firstIs1 = /\b1\b/.test(firstText) || /deficiente|nunca|malo/.test(firstText);
                const lastIs5 = /\b5\b/.test(lastText) || /excelente|siempre/.test(lastText);

                const firstIs5 = /\b5\b/.test(firstText) || /excelente|siempre/.test(firstText);
                const lastIs1 = /\b1\b/.test(lastText) || /deficiente|nunca|malo/.test(lastText);

                if (firstIs5 || lastIs1) {
                    // Escala descendente: índice 0 es 5, índice final es 1
                    const idx = Math.min(radios.length - 1, Math.max(0, Math.round((5 - targetNum) / 4 * (radios.length - 1))));
                    return radios[idx];
                }

                // Escala ascendente estándar (BanWeb y la gran mayoría): índice 0 es 1, índice final es 5
                const idx = Math.min(radios.length - 1, Math.max(0, Math.round((targetNum - 1) / 4 * (radios.length - 1))));
                return radios[idx] || radios[0];
            },

            execute() {
                const targetValue = document.getElementById('select-nota-toolkit')?.value || '5';
                let selectedCount = 0;

                // Agrupar todos los radio buttons del formulario por su nombre
                const groups = {};
                document.querySelectorAll('input[type="radio"]').forEach(radio => {
                    if (radio.disabled) return;
                    const name = radio.name || 'unnamed';
                    if (!groups[name]) groups[name] = [];
                    groups[name].push(radio);
                });

                Object.values(groups).forEach(radiosInGroup => {
                    // En Moodle, filtrar radios que no pertenezcan a la encuesta si hay otros controles en la página
                    const isMoodle = window.location.hostname.includes('virtual.unipiloto.edu.co');
                    if (isMoodle) {
                        const inSurvey = radiosInGroup.some(r => r.closest('.feedback-item-multichoice, .form-check-inline, .form-check, [class*="feedback_item"]'));
                        if (!inSurvey && radiosInGroup.length < 3) return;
                    }

                    const radioToSelect = this.findBestRadio(radiosInGroup, targetValue);
                    if (radioToSelect) {
                        radioToSelect.checked = true;
                        radioToSelect.dispatchEvent(new Event('change', { bubbles: true }));
                        radioToSelect.dispatchEvent(new Event('input', { bubbles: true }));
                        radioToSelect.click();
                        selectedCount++;
                    }
                });

                alert(`✅ ¡Listo! Se marcaron ${selectedCount} respuestas con la nota ${targetValue}.`);
                window.scrollTo(0, document.body.scrollHeight);
            }
        };

        const TimerModule = {
            isActive: false,
            intervalId: null,

            start() {
                if (this.isActive) {
                    alert('⚠️ El temporizador ya se encuentra en ejecución.');
                    return;
                }

                let detectedMinutes = 5;
                const regexMatch = document.body.innerText.match(/(?:dedicar al menos|established in|at least|minimum of|establecido en|menos|mínimo de)\s+(\d+)\s+(?:minutes|minutos)/i);
                if (regexMatch && regexMatch[1]) detectedMinutes = parseInt(regexMatch[1]);

                const totalMs = detectedMinutes * 60 * 1000;
                const targetEndTime = Date.now() + totalMs;
                let lastKeepAliveMinute = -1;

                this.isActive = true;
                State.timerActive = true;

                try {
                    Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });
                    Object.defineProperty(document, 'hidden', { value: false, writable: true });
                } catch (e) { /* noop */ }

                const timerDisplay = document.getElementById('toolkit-timer-display');
                const timerTextSpan = document.getElementById('toolkit-timer-text');
                const timerButton = document.getElementById('btn-tk-timer');

                if (timerDisplay) timerDisplay.style.display = 'block';
                if (timerButton) {
                    timerButton.classList.add('tk-btn-secondary');
                    timerButton.classList.remove('tk-btn-primary');
                    timerButton.innerHTML = `${UiModule.Icons.loader} Temporizador en Curso...`;
                    timerButton.disabled = true;
                }

                const self = this;
                this.intervalId = setInterval(() => {
                    const now = Date.now();
                    const remainingMs = Math.max(0, targetEndTime - now);

                    const currentMinuteSlot = Math.floor((totalMs - remainingMs) / 60000);
                    if (currentMinuteSlot > lastKeepAliveMinute) {
                        lastKeepAliveMinute = currentMinuteSlot;
                        document.querySelectorAll('video, audio').forEach(m => {
                            m.muted = true;
                            m.volume = 0;
                            m.play().catch(() => { /* noop */ });
                        });
                        window.scrollBy(0, 10);
                        setTimeout(() => window.scrollBy(0, -10), 100);
                    }

                    const minutesLeft = Math.floor(remainingMs / 60000);
                    const secondsLeft = Math.floor((remainingMs % 60000) / 1000);
                    if (timerTextSpan) timerTextSpan.innerText = `${minutesLeft.toString().padStart(2, '0')}:${secondsLeft.toString().padStart(2, '0')}`;

                    if (remainingMs <= 0) {
                        clearInterval(self.intervalId);
                        self.isActive = false;
                        State.timerActive = false;
                        self.intervalId = null;
                        document.title = '🔴 ¡Finalizado! - ' + State.originalTitle;
                        if (timerButton) {
                            timerButton.classList.remove('tk-btn-secondary');
                            timerButton.classList.add('tk-btn-primary');
                            timerButton.innerHTML = `${UiModule.Icons.clock} Iniciar Temporizador`;
                            timerButton.disabled = false;
                        }
                        if (timerDisplay) timerDisplay.style.display = 'none';
                        alert('⏱️ ¡El tiempo establecido ha finalizado con éxito!');
                    }
                }, 1000);

                alert(`⏱️ Temporizador e inyección anti-inactividad iniciados por ${detectedMinutes} minutos.`);
            }
        };

        const ScormModule = {
            findApi(win) {
                try {
                    if (!win) return null;
                    if (win.API) return win.API;
                    if (win.API_1484_11) return win.API_1484_11;
                    if (win.opener && !win.opener.closed) {
                        const foundOpener = this.findApi(win.opener);
                        if (foundOpener) return foundOpener;
                    }
                    if (win.frames && win.frames.length > 0) {
                        for (let i = 0; i < win.frames.length; i++) {
                            const found = this.findApi(win.frames[i]);
                            if (found) return found;
                        }
                    }
                    if (win.parent && win.parent !== win) return this.findApi(win.parent);
                    if (win.top && win.top !== win) return this.findApi(win.top);
                } catch (e) { /* noop */ }
                return null;
            },

            complete() {
                let scormApi = this.findApi(window);
                if (!scormApi) {
                    const iframes = document.querySelectorAll('iframe');
                    for (const iframe of iframes) {
                        try {
                            scormApi = this.findApi(iframe.contentWindow);
                            if (scormApi) break;
                        } catch (e) { /* noop */ }
                    }
                }

                if (scormApi) {
                    try {
                        if (typeof scormApi.LMSInitialize === 'function') scormApi.LMSInitialize('');
                        if (typeof scormApi.Initialize === 'function') scormApi.Initialize('');

                        if (typeof scormApi.LMSSetValue === 'function') {
                            scormApi.LMSSetValue('cmi.core.lesson_status', 'completed');
                            scormApi.LMSSetValue('cmi.core.score.raw', '100');
                        }
                        if (typeof scormApi.SetValue === 'function') {
                            scormApi.SetValue('cmi.completion_status', 'completed');
                            scormApi.SetValue('cmi.success_status', 'passed');
                            scormApi.SetValue('cmi.score.raw', '100');
                        }

                        if (typeof scormApi.LMSCommit === 'function') scormApi.LMSCommit('');
                        if (typeof scormApi.Commit === 'function') scormApi.Commit('');

                        setTimeout(() => {
                            if (typeof scormApi.LMSFinish === 'function') scormApi.LMSFinish('');
                            if (typeof scormApi.Terminate === 'function') scormApi.Terminate('');
                            alert('✅ ¡SCORM completado al 100%!');
                        }, 1000);
                    } catch (e) {
                        alert('❌ Error al ejecutar los comandos en la API SCORM.');
                    }
                } else {
                    alert('❌ No se detectó ninguna API SCORM activa.');
                }
            }
        };

        const StorageKeys = {
            ACTIVE: 'moodle_toolkit_auto_active',
            LAST_URL: 'moodle_toolkit_last_url'
        };

        const AutoAdvanceModule = {
            start() {
                localStorage.setItem(StorageKeys.ACTIVE, 'true');
                localStorage.setItem(StorageKeys.LAST_URL, window.location.href);
                this.triggerNext();
            },

            stop(showAlert = true) {
                localStorage.removeItem(StorageKeys.ACTIVE);
                localStorage.removeItem(StorageKeys.LAST_URL);
                if (showAlert) alert('🛑 Auto-avance detenido con éxito.');
            },

            triggerNext() {
                if (localStorage.getItem(StorageKeys.ACTIVE) !== 'true') return;

                setTimeout(() => {
                    const nextBtn = Array.from(document.querySelectorAll('button, input[type="submit"]')).find(el => {
                        if (el.disabled) return false;
                        const text = (el.innerText || el.value || '').trim().toLowerCase();
                        const form = el.closest('form');
                        const isLessonContinue = form && form.action && form.action.includes('mod/lesson/continue.php');
                        return isLessonContinue && (text === 'siguiente' || text === 'next' || text.includes('siguiente'));
                    });

                    if (nextBtn) {
                        localStorage.setItem(StorageKeys.LAST_URL, window.location.href);
                        console.log('⚡ Moodle Toolkit | Botón de Lección Siguiente detectado, avanzando...');
                        nextBtn.click();
                    } else {
                        this.stop(false);
                        alert('🎉 ¡Lección completada al 100%! Ya no hay más páginas.');
                    }
                }, 2500);
            }
        };

        const QuizModule = {
            storagePrefix: 'moodle_quiz_memory_',
            globalIndexKey: 'moodle_quiz_global_index',

            getQuizId() {
                const urlParams = new URLSearchParams(window.location.search);
                if (urlParams.get('cmid')) return urlParams.get('cmid');

                // 1. From response form action or hidden inputs in attempt.php
                const respForm = document.querySelector('form#responseform, form[action*="processattempt.php"], form[action*="attempt.php"]');
                if (respForm) {
                    const actionCmid = respForm.getAttribute('action')?.match(/[?&]cmid=(\d+)/);
                    if (actionCmid) return actionCmid[1];
                    const inputCmid = respForm.querySelector('input[name="cmid"]')?.value;
                    if (inputCmid) return inputCmid;
                }

                // 2. From body class (Moodle standard: cmid-XXXXX)
                const cmidClass = document.body?.className.match(/\bcmid-(\d+)\b/);
                if (cmidClass && cmidClass[1]) return cmidClass[1];

                // 3. From breadcrumb link (always points to current quiz view.php?id=...)
                const breadcrumbLink = document.querySelector('.breadcrumb a[href*="/mod/quiz/view.php"], .breadcrumb-item a[href*="/mod/quiz/view.php"], nav[aria-label*="breadcrumb" i] a[href*="/mod/quiz/view.php"]');
                if (breadcrumbLink) {
                    const m = breadcrumbLink.href.match(/[?&]id=(\d+)/);
                    if (m) return m[1];
                }

                // 4. From active navigation item in drawer / course index
                const activeNav = document.querySelector('.nav-link.active[href*="/mod/quiz/view.php"], .list-group-item.active[href*="/mod/quiz/view.php"], [aria-current="page"][href*="/mod/quiz/view.php"], .active[href*="/mod/quiz/view.php"]');
                if (activeNav) {
                    const m = activeNav.href.match(/[?&]id=(\d+)/);
                    if (m) return m[1];
                }

                // 5. Any generic input[name="cmid"]
                const cmidInput = document.querySelector('input[name="cmid"]');
                if (cmidInput && cmidInput.value) return cmidInput.value;

                // 6. Header title
                const h1Text = document.querySelector('#page-header h1, .page-header-headings h1, h1, h2')?.innerText?.trim();
                if (h1Text) return this.normalizeText(h1Text).substring(0, 40);

                return 'default_quiz';
            },

            normalizeText(str) {
                if (!str) return '';
                return str
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .toLowerCase()
                    .replace(/\s+/g, ' ')
                    .trim();
            },

            cleanQuestionKey(qEl) {
                const qtext = qEl.querySelector('.qtext') || qEl.querySelector('.content .formulation');
                if (!qtext) return '';
                const clone = qtext.cloneNode(true);
                clone.querySelectorAll('script[type*="math/tex"]').forEach(sc => {
                    const span = document.createElement('span');
                    span.textContent = ` ${sc.textContent} `;
                    sc.replaceWith(span);
                });
                clone.querySelectorAll('.MathJax, .MathJax_Preview, .mjx-chtml, mjx-container').forEach(el => el.remove());
                clone.querySelectorAll('.accesshide, .sr-only, select, input, script, style').forEach(el => el.remove());
                clone.querySelectorAll('img').forEach(img => {
                    const alt = img.getAttribute('alt') || img.src.split('/').pop().split('?')[0];
                    const span = document.createElement('span');
                    span.textContent = ` [img:${alt}] `;
                    img.replaceWith(span);
                });
                let raw = clone.innerText || clone.textContent || '';
                raw = raw.replace(/^pregunta\s*\d+\s*[:.-]?\s*/i, '').replace(/^\d+[\s.)-]+\s*/, '');
                return this.normalizeText(raw);
            },

            cleanOptionText(optEl) {
                if (!optEl) return '';
                const clone = optEl.cloneNode(true);
                clone.querySelectorAll('script[type*="math/tex"]').forEach(sc => {
                    const span = document.createElement('span');
                    span.textContent = ` ${sc.textContent} `;
                    sc.replaceWith(span);
                });
                clone.querySelectorAll('.MathJax, .MathJax_Preview, .mjx-chtml, mjx-container').forEach(el => el.remove());
                clone.querySelectorAll('input, .answernumber, .icon, .feedback, .sr-only, .accesshide, .tk-badge-wrong, .tk-badge-correct, .tk-badge-review-correct, .tk-badge-review-incorrect, script, style').forEach(el => el.remove());
                let raw = clone.innerText || clone.textContent || '';
                raw = raw.replace(/^[a-e0-9][.)\-]\s*/i, '');
                return this.normalizeText(raw);
            },

            getOptionCopyText(optEl) {
                if (!optEl) return '';
                const clone = optEl.cloneNode(true);
                clone.querySelectorAll('input, .icon, .feedback, .sr-only, .accesshide, .tk-badge-wrong, .tk-badge-correct, .tk-badge-review-correct, .tk-badge-review-incorrect, .tk-badge-deduced, script, style').forEach(el => el.remove());
                const raw = clone.innerText || clone.textContent || '';
                return raw.replace(/\s+/g, ' ').trim();
            },

            parseRightAnswers(rightAnswerEl) {
                if (!rightAnswerEl) return [];
                let raw = rightAnswerEl.innerText || rightAnswerEl.textContent || '';
                raw = raw.replace(/^(?:la respuesta correcta es|las respuestas correctas son|the correct answer is|the correct answers are|respuesta correcta)\s*:\s*/i, '').trim();
                raw = raw.replace(/^['"«“](.*)['"»”]$/, '$1').trim();
                if (!raw) return [];
                const norm = this.cleanOptionText(rightAnswerEl);
                return norm ? [norm] : [];
            },

            isQuestionCorrect(qEl) {
                if (qEl.classList.contains('correct')) return true;
                if (qEl.classList.contains('incorrect')) return false;

                const stateText = (qEl.querySelector('.info .state')?.innerText || '').toLowerCase();
                if (stateText.includes('correcta') || stateText.includes('correct')) {
                    if (stateText.includes('parcialmente') || stateText.includes('partially')) return null;
                    return true;
                }
                if (stateText.includes('incorrecta') || stateText.includes('incorrect')) return false;

                const gradeText = qEl.querySelector('.info .grade')?.innerText || '';
                const m = gradeText.match(/([\d.,]+)\s*(?:sobre|out of|\/)\s*([\d.,]+)/i);
                if (m) {
                    const pts = parseFloat(m[1].replace(',', '.'));
                    const max = parseFloat(m[2].replace(',', '.'));
                    if (max > 0) {
                        if (pts >= max) return true;
                        if (pts === 0) return false;
                        return null;
                    }
                }
                return null;
            },

            getInputFeedbackState(el, qEl, allowQuestionFallback = true) {
                const next = el.nextElementSibling;
                if (next) {
                    if (next.querySelector('.text-success, .fa-check, img[src*="check"], [title*="correct" i]') ||
                        next.classList.contains('text-success') || next.classList.contains('fa-check') || next.classList.contains('correct')) {
                        return 'correct';
                    }
                    if (next.querySelector('.text-danger, .fa-remove, .fa-times, .fa-xmark, .fa-close, img[src*="cross"], [title*="incorrect" i]') ||
                        next.classList.contains('text-danger') || next.classList.contains('fa-remove') || next.classList.contains('fa-times') || next.classList.contains('incorrect')) {
                        return 'incorrect';
                    }
                }

                const rawContainer = el.closest('div[class*="r"], .form-check, tr, p, li, .control, .feedbackspan') || el.parentElement;
                const container = (rawContainer && !rawContainer.classList.contains('answer') && !rawContainer.classList.contains('que'))
                    ? rawContainer
                    : el.parentElement;

                if (container && !container.classList.contains('answer') && !container.classList.contains('que')) {
                    const icons = container.querySelectorAll('.icon, i, img, .feedbackspan, span[class*="feedback"]');
                    for (const icon of icons) {
                        const html = icon.outerHTML || '';
                        const title = (icon.getAttribute('title') || icon.getAttribute('aria-label') || '').toLowerCase();
                        const alt = (icon.getAttribute('alt') || '').toLowerCase();
                        const cls = icon.className || '';

                        if (cls.includes('text-success') || cls.includes('fa-check') || title.includes('correct') || alt.includes('correct') || html.includes('text-success')) {
                            return 'correct';
                        }
                        if (cls.includes('text-danger') || cls.includes('fa-remove') || cls.includes('fa-times') || cls.includes('fa-xmark') || title.includes('incorrect') || alt.includes('incorrect') || html.includes('text-danger')) {
                            return 'incorrect';
                        }
                    }
                }

                if (allowQuestionFallback) {
                    const qState = this.isQuestionCorrect(qEl);
                    if (qState === true) return 'correct';
                    if (qState === false) return 'incorrect';
                }

                return null;
            },

            getBlankKey(el, index) {
                const row = el.closest('tr, li, p, div') || el.parentElement;
                let text = '';
                if (row) {
                    const clone = row.cloneNode(true);
                    clone.querySelectorAll('select, input, .feedbackspan, .icon, script, style, .sr-only, .accesshide, .tk-badge-review-correct, .tk-badge-review-incorrect').forEach(n => n.remove());
                    text = this.normalizeText(clone.innerText || clone.textContent || '');
                }
                const name = el.getAttribute('name') || '';
                const subMatch = name.match(/sub(\d+)/i) || name.match(/_(\d+)/);
                const subId = subMatch ? subMatch[1] : '';

                return {
                    key: text ? text.substring(0, 60) : `idx_${index}`,
                    subId: subId,
                    index: index
                };
            },

            findBlankRecord(qRecord, el, index) {
                if (!qRecord || !qRecord.blanks) return null;
                const { key, subId } = this.getBlankKey(el, index);

                if (qRecord.blanks[key]) return qRecord.blanks[key];

                for (const b of Object.values(qRecord.blanks)) {
                    if (key && b.key && this.matchText(key, b.key)) return b;
                }

                // Solo usar coincidencia posicional si la clave de texto está vacía (para no mezclar filas barajadas)
                if (!key || key.startsWith('idx_')) {
                    if (subId && qRecord.blanks[subId]) return qRecord.blanks[subId];
                    if (qRecord.blanks[index]) return qRecord.blanks[index];
                    if (qRecord.blanks[`idx_${index}`]) return qRecord.blanks[`idx_${index}`];

                    for (const b of Object.values(qRecord.blanks)) {
                        if (b.index === index) return b;
                        if (subId && b.subId === subId) return b;
                    }
                }
                return null;
            },

            getQuizData(quizId) {
                const key = `${this.storagePrefix}${quizId}`;
                try {
                    const data = JSON.parse(localStorage.getItem(key) || '{}');
                    if (data && data.questions && Object.keys(data.questions).length > 0) {
                        return data;
                    }
                } catch (e) { /* noop */ }

                // Fallback: If quizId didn't match directly, search for any saved quiz with matching title
                try {
                    const currentTitle = this.normalizeText(document.querySelector('#page-header h1, .page-header-headings h1, h1, h2')?.innerText || '');
                    if (currentTitle) {
                        for (let i = 0; i < localStorage.length; i++) {
                            const k = localStorage.key(i);
                            if (k && k.startsWith(this.storagePrefix) && k !== key) {
                                const d = JSON.parse(localStorage.getItem(k) || '{}');
                                if (d && d.questions && Object.keys(d.questions).length > 0) {
                                    if (d.title && (this.normalizeText(d.title) === currentTitle || this.matchText(this.normalizeText(d.title), currentTitle))) {
                                        return d;
                                    }
                                }
                            }
                        }
                    }
                } catch (e) { /* noop */ }

                return {};
            },

            saveQuizData(quizId, questionResults, replaceCorrect = false) {
                const storageKey = `${this.storagePrefix}${quizId}`;
                let data = this.getQuizData(quizId);
                if (!data.questions) data.questions = {};
                data.lastUpdated = Date.now();
                data.quizId = quizId;
                data.title = document.querySelector('#page-header h1, .page-header-headings h1, h1, h2')?.innerText?.trim() || '';

                questionResults.forEach(res => {
                    if (!res || !res.key) return;
                    if (!data.questions[res.key]) {
                        data.questions[res.key] = { correct: [], incorrect: [], blanks: {} };
                    }
                    const qRecord = data.questions[res.key];
                    if (!qRecord.blanks) qRecord.blanks = {};

                    if ((replaceCorrect || res.isSingleChoice) && (res.correct || []).length > 0) {
                        qRecord.correct = [...res.correct];
                        res.correct.forEach(c => {
                            const idx = qRecord.incorrect.indexOf(c);
                            if (idx !== -1) qRecord.incorrect.splice(idx, 1);
                        });
                    } else {
                        (res.correct || []).forEach(c => {
                            if (!qRecord.correct.includes(c)) qRecord.correct.push(c);
                            const idx = qRecord.incorrect.indexOf(c);
                            if (idx !== -1) qRecord.incorrect.splice(idx, 1);
                        });
                    }

                    (res.incorrect || []).forEach(inc => {
                        if (!qRecord.incorrect.includes(inc) && !qRecord.correct.includes(inc)) {
                            qRecord.incorrect.push(inc);
                        }
                    });

                    if (res.blanks) {
                        for (const [bKey, bVal] of Object.entries(res.blanks)) {
                            if (!qRecord.blanks[bKey]) {
                                qRecord.blanks[bKey] = bVal;
                            } else {
                                const existing = qRecord.blanks[bKey];
                                (bVal.correct || []).forEach(c => {
                                    if (!existing.correct.includes(c)) existing.correct.push(c);
                                    const idx = existing.incorrect.indexOf(c);
                                    if (idx !== -1) existing.incorrect.splice(idx, 1);
                                });
                                (bVal.incorrect || []).forEach(inc => {
                                    if (!existing.incorrect.includes(inc) && !existing.correct.includes(inc)) {
                                        existing.incorrect.push(inc);
                                    }
                                });
                            }
                        }
                    }
                });

                localStorage.setItem(storageKey, JSON.stringify(data));
                this.updateGlobalIndex(questionResults, replaceCorrect);
                return data;
            },

            updateGlobalIndex(questionResults, replaceCorrect = false) {
                try {
                    let globalData = JSON.parse(localStorage.getItem(this.globalIndexKey) || '{}');
                    questionResults.forEach(res => {
                        if (!res || !res.key) return;
                        if (!globalData[res.key]) globalData[res.key] = { correct: [], incorrect: [], blanks: {} };
                        const g = globalData[res.key];
                        if (!g.blanks) g.blanks = {};

                        if ((replaceCorrect || res.isSingleChoice) && (res.correct || []).length > 0) {
                            g.correct = [...res.correct];
                            res.correct.forEach(c => {
                                const idx = g.incorrect.indexOf(c);
                                if (idx !== -1) g.incorrect.splice(idx, 1);
                            });
                        } else {
                            (res.correct || []).forEach(c => {
                                if (!g.correct.includes(c)) g.correct.push(c);
                                const idx = g.incorrect.indexOf(c);
                                if (idx !== -1) g.incorrect.splice(idx, 1);
                            });
                        }
                        (res.incorrect || []).forEach(inc => {
                            if (!g.incorrect.includes(inc) && !g.correct.includes(inc)) {
                                g.incorrect.push(inc);
                            }
                        });
                        if (res.blanks) {
                            for (const [bKey, bVal] of Object.entries(res.blanks)) {
                                g.blanks[bKey] = bVal;
                            }
                        }
                    });
                    localStorage.setItem(this.globalIndexKey, JSON.stringify(globalData));
                } catch (e) { /* noop */ }
            },

            findQuestionRecord(qKey, currentQuizData) {
                if (currentQuizData?.questions?.[qKey]) {
                    return currentQuizData.questions[qKey];
                }
                if (currentQuizData?.questions) {
                    for (const [key, val] of Object.entries(currentQuizData.questions)) {
                        if (this.matchText(qKey, key)) return val;
                    }
                }
                try {
                    const globalData = JSON.parse(localStorage.getItem(this.globalIndexKey) || '{}');
                    if (globalData[qKey]) return globalData[qKey];
                    for (const [key, val] of Object.entries(globalData)) {
                        if (this.matchText(qKey, key)) return val;
                    }
                } catch (e) { /* noop */ }
                return null;
            },

            matchText(a, b) {
                if (!a || !b) return false;
                if (a === b) return true;
                if (a.length > 20 && b.length > 20) {
                    const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
                    if (ratio >= 0.8 && (a.includes(b) || b.includes(a))) return true;
                }
                return false;
            },

            matchOption(optText, targetText) {
                if (!optText || !targetText) return false;
                const cleanOpt = this.normalizeText(optText);
                const cleanTarget = this.normalizeText(targetText);
                if (cleanOpt === cleanTarget) return true;
                if (cleanOpt.length > 8 && cleanTarget.length > 8) {
                    const ratio = Math.min(cleanOpt.length, cleanTarget.length) / Math.max(cleanOpt.length, cleanTarget.length);
                    if (ratio >= 0.82 && (cleanOpt.includes(cleanTarget) || cleanTarget.includes(cleanOpt))) return true;
                }
                return false;
            },

            scanReviewPage(isManualRescan = false) {
                const quizId = this.getQuizId();
                const questionEls = document.querySelectorAll('.que');
                if (questionEls.length === 0) return { correctCount: 0, incorrectCount: 0 };

                const results = [];
                let totalCorrect = 0;
                let totalIncorrect = 0;

                questionEls.forEach(qEl => {
                    const qKey = this.cleanQuestionKey(qEl);
                    if (!qKey) return;

                    const rightAnswerEl = qEl.querySelector('.rightanswer');
                    const revealedRightAnswers = this.parseRightAnswers(rightAnswerEl);

                    const correctList = new Set();
                    const incorrectList = new Set();
                    const blanks = {};

                    revealedRightAnswers.forEach(ans => correctList.add(ans));

                    // 1. SCAN RADIOS & CHECKBOXES
                    const inputs = Array.from(qEl.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]'));
                    const isSingleChoice = inputs.some(i => i.type === 'radio') && !inputs.some(i => i.type === 'checkbox');
                    inputs.forEach(input => {
                        const row = input.closest('div[class*="r"], .form-check, li, tr') || input.parentElement;
                        const optText = this.cleanOptionText(row || input.parentElement);
                        if (!optText) return;

                        const isChecked = input.checked || input.hasAttribute('checked');
                        // Solo usar fallback a estado general de la pregunta si la opción fue marcada por el usuario
                        const state = this.getInputFeedbackState(input, qEl, isChecked);

                        if (state === 'correct') {
                            correctList.add(optText);
                            this.markReviewOptionUI(row, 'correct');
                        } else if (state === 'incorrect') {
                            incorrectList.add(optText);
                            this.markReviewOptionUI(row, 'incorrect');
                        }
                    });

                    // 2. SCAN SELECT DROPDOWNS (Gapselect, Cloze, Match)
                    const selects = Array.from(qEl.querySelectorAll('select'));
                    selects.forEach((sel, i) => {
                        const { key: bKey, subId } = this.getBlankKey(sel, i);
                        const selectedOpt = sel.options[sel.selectedIndex];
                        const optText = this.cleanOptionText(selectedOpt || sel);
                        const optVal = sel.value;
                        const state = this.getInputFeedbackState(sel, qEl);

                        if (state === 'correct' && optText) {
                            blanks[bKey] = { type: 'select', key: bKey, subId, index: i, correct: [optText], incorrect: [], value: optVal };
                            this.markReviewBlankUI(sel, 'correct');
                            totalCorrect++;
                        } else if (state === 'incorrect' && optText) {
                            blanks[bKey] = { type: 'select', key: bKey, subId, index: i, correct: [], incorrect: [optText], value: optVal };
                            this.markReviewBlankUI(sel, 'incorrect');
                            totalIncorrect++;
                        }
                    });

                    // 3. SCAN TEXT INPUTS (Cloze / Multianswer / Shortanswer fill-in-the-blanks)
                    const textInputs = Array.from(qEl.querySelectorAll('input[type="text"]'));
                    textInputs.forEach((txt, i) => {
                        if (txt.closest('.sr-only, .accesshide')) return;
                        const { key: bKey, subId } = this.getBlankKey(txt, i);
                        const val = (txt.value || '').trim();
                        const state = this.getInputFeedbackState(txt, qEl);

                        if (state === 'correct' && val) {
                            blanks[bKey] = { type: 'text', key: bKey, subId, index: i, correct: [val], incorrect: [] };
                            this.markReviewBlankUI(txt, 'correct');
                            totalCorrect++;
                        } else if (state === 'incorrect' && val) {
                            blanks[bKey] = { type: 'text', key: bKey, subId, index: i, correct: [], incorrect: [val] };
                            this.markReviewBlankUI(txt, 'incorrect');
                            totalIncorrect++;
                        }
                    });

                    // 4. SCAN DRAG AND DROP (ddwtos, ddimageortext, ddmarker)
                    const dropZones = Array.from(qEl.querySelectorAll('.dropzone, .drop.place, span.place, span[class*="place"]')).filter(el => {
                        return !el.classList.contains('draghome') && !el.classList.contains('drag');
                    });
                    dropZones.forEach((dz, i) => {
                        const pMatch = dz.className.match(/\bplace(\d+)\b/);
                        const placeNum = pMatch ? pMatch[1] : (i + 1).toString();
                        const bKey = `dd_p${placeNum}`;

                        const placedEl = dz.querySelector('.draghome, .drag, .choice, span') || dz;
                        const droppedText = this.cleanOptionText(placedEl);

                        const hiddenInput = qEl.querySelector(`input[name$="_p${placeNum}"], input.place${placeNum}`);
                        const choiceVal = hiddenInput?.value || '';

                        const state = this.getInputFeedbackState(dz, qEl);
                        if (state === 'correct' && droppedText) {
                            blanks[bKey] = { type: 'dd', key: bKey, placeNum, index: i, correct: [droppedText], incorrect: [], choiceVal };
                            this.markReviewBlankUI(dz, 'correct');
                            totalCorrect++;
                        } else if (state === 'incorrect' && droppedText) {
                            blanks[bKey] = { type: 'dd', key: bKey, placeNum, index: i, correct: [], incorrect: [droppedText], choiceVal };
                            this.markReviewBlankUI(dz, 'incorrect');
                            totalIncorrect++;
                        }
                    });

                    totalCorrect += correctList.size;
                    totalIncorrect += incorrectList.size;

                    results.push({
                        key: qKey,
                        correct: Array.from(correctList),
                        incorrect: Array.from(incorrectList),
                        blanks: blanks,
                        isSingleChoice: isSingleChoice
                    });
                });

                const savedData = this.saveQuizData(quizId, results, isManualRescan);
                this.updatePanelReviewStats(savedData);
                return { correctCount: totalCorrect, incorrectCount: totalIncorrect };
            },

            markReviewOptionUI(row, type) {
                if (!row || row.dataset.tkReviewMarked) return;
                row.dataset.tkReviewMarked = 'true';
                const label = row.querySelector('label') || row;
                if (type === 'correct') {
                    if (!row.querySelector('.tk-badge-review-correct')) {
                        const badge = document.createElement('span');
                        badge.className = 'tk-badge-review-correct';
                        badge.innerHTML = `${UiModule.Icons.checkCircle} <span>Guardada</span>`;
                        badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:8px; display:inline-flex; align-items:center; gap:4px; vertical-align:middle;';
                        label.appendChild(badge);
                    }
                } else if (type === 'incorrect') {
                    if (!row.querySelector('.tk-badge-review-incorrect')) {
                        const badge = document.createElement('span');
                        badge.className = 'tk-badge-review-incorrect';
                        badge.innerHTML = `${UiModule.Icons.xCircle} <span>Guardada (para tachar)</span>`;
                        badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:8px; display:inline-flex; align-items:center; gap:4px; vertical-align:middle;';
                        label.appendChild(badge);
                    }
                }
            },

            markReviewBlankUI(el, type) {
                const parent = el.parentElement;
                if (!parent || parent.dataset.tkBlankMarked) return;
                parent.dataset.tkBlankMarked = 'true';

                if (type === 'correct') {
                    el.style.borderColor = '#22c55e';
                    if (!parent.querySelector('.tk-badge-review-correct')) {
                        const badge = document.createElement('span');
                        badge.className = 'tk-badge-review-correct';
                        badge.innerHTML = `${UiModule.Icons.checkCircle} <span>Guardada</span>`;
                        badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 5px; border-radius:4px; font-weight:600; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                        parent.appendChild(badge);
                    }
                } else if (type === 'incorrect') {
                    el.style.borderColor = '#ef4444';
                    if (!parent.querySelector('.tk-badge-review-incorrect')) {
                        const badge = document.createElement('span');
                        badge.className = 'tk-badge-review-incorrect';
                        badge.innerHTML = `${UiModule.Icons.xCircle} <span>Guardada (para tachar)</span>`;
                        badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 5px; border-radius:4px; font-weight:600; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                        parent.appendChild(badge);
                    }
                }
            },

            applyAttemptAnswers() {
                const quizId = this.getQuizId();
                const data = this.getQuizData(quizId);
                const questionEls = document.querySelectorAll('.que');
                if (questionEls.length === 0) return { filledCount: 0, struckCount: 0 };

                let filledCount = 0;
                let struckCount = 0;

                questionEls.forEach(qEl => {
                    const qKey = this.cleanQuestionKey(qEl);
                    if (!qKey) return;

                    const record = this.findQuestionRecord(qKey, data);
                    if (!record) return;

                    const { correct = [], incorrect = [] } = record;

                    // 1. APPLY RADIOS & CHECKBOXES
                    const inputs = Array.from(qEl.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]'));
                    const isSingleChoice = inputs.some(i => i.type === 'radio') && !inputs.some(i => i.type === 'checkbox');
                    const parsedInputs = inputs.map(input => {
                        const row = input.closest('div[class*="r"], .form-check, li, tr') || input.parentElement;
                        const optText = this.cleanOptionText(row || input.parentElement);
                        return { input, row, optText };
                    }).filter(item => item.optText);

                    const matchedCorrect = parsedInputs.filter(item => correct.some(c => this.matchOption(item.optText, c)));
                    // Si es selección única (radio) pero hay múltiples coincidencias (datos corruptos de versiones previas), no autoseleccionar al azar
                    const safeToAutoSelect = !isSingleChoice || matchedCorrect.length === 1;

                    parsedInputs.forEach(({ input, row, optText }) => {
                        const isWrong = incorrect.some(inc => this.matchOption(optText, inc));
                        if (isWrong && !(safeToAutoSelect && matchedCorrect.some(m => m.input === input))) {
                            this.markOptionIncorrect(row, input);
                            struckCount++;
                        }

                        if (safeToAutoSelect && matchedCorrect.some(m => m.input === input)) {
                            this.markOptionCorrectAndSelect(row, input);
                            filledCount++;
                        }
                    });

                    // 2. APPLY SELECT DROPDOWNS (Gapselect, Cloze, Match)
                    const selects = Array.from(qEl.querySelectorAll('select'));
                    selects.forEach((sel, i) => {
                        const blank = this.findBlankRecord(record, sel, i);
                        if (!blank) return;

                        if (blank.correct && blank.correct.length > 0) {
                            const target = blank.correct[0];
                            const matchOpt = Array.from(sel.options).find(o => this.matchOption(this.cleanOptionText(o), target));
                            if (matchOpt) {
                                sel.value = matchOpt.value;
                                sel.selectedIndex = matchOpt.index;
                                sel.dispatchEvent(new Event('change', { bubbles: true }));
                                sel.dispatchEvent(new Event('input', { bubbles: true }));
                                sel.style.border = '2px solid #22c55e';
                                sel.style.backgroundColor = '#f0fdf4';

                                if (!sel.parentElement.querySelector('.tk-badge-correct')) {
                                    const badge = document.createElement('span');
                                    badge.className = 'tk-badge-correct';
                                    badge.innerHTML = `${UiModule.Icons.check} <span>Prellenada</span>`;
                                    badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                    sel.parentElement.appendChild(badge);
                                }
                                filledCount++;
                            }
                        }

                        if (blank.incorrect && blank.incorrect.length > 0) {
                            const wrongTarget = blank.incorrect[0];
                            const wrongOpt = Array.from(sel.options).find(o => this.matchOption(this.cleanOptionText(o), wrongTarget));
                            if (wrongOpt) {
                                if (!wrongOpt.text.includes('[Incorrecta')) {
                                    wrongOpt.text += ' [Incorrecta en intento previo]';
                                    wrongOpt.style.color = '#dc2626';
                                }
                                sel.style.border = '2px solid #ef4444';
                                sel.style.backgroundColor = '#fef2f2';

                                if (!sel.parentElement.querySelector('.tk-badge-wrong')) {
                                    const badge = document.createElement('span');
                                    badge.className = 'tk-badge-wrong';
                                    badge.innerHTML = `${UiModule.Icons.xCircle} <span>Intento anterior: "${wrongTarget}"</span>`;
                                    badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                    sel.parentElement.appendChild(badge);
                                }

                                const realOptions = Array.from(sel.options).filter(o => o.value !== '' && o.text.trim() !== '' && !o.text.includes('Choose') && !o.text.includes('Elegir'));
                                if (realOptions.length === 2) {
                                    const otherOpt = realOptions.find(o => !this.matchOption(this.cleanOptionText(o), wrongTarget));
                                    if (otherOpt && (!blank.correct || blank.correct.length === 0)) {
                                        sel.value = otherOpt.value;
                                        sel.selectedIndex = otherOpt.index;
                                        sel.dispatchEvent(new Event('change', { bubbles: true }));
                                        sel.dispatchEvent(new Event('input', { bubbles: true }));
                                        sel.style.border = '2px solid #22c55e';
                                        sel.style.backgroundColor = '#f0fdf4';

                                        if (!sel.parentElement.querySelector('.tk-badge-deduced')) {
                                            const deduceBadge = document.createElement('span');
                                            deduceBadge.className = 'tk-badge-deduced';
                                            deduceBadge.innerHTML = `${UiModule.Icons.check} <b>Prellenada (${otherOpt.text})</b> [deducida]`;
                                            deduceBadge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                            sel.parentElement.appendChild(deduceBadge);
                                        }
                                        filledCount++;
                                    }
                                }
                                struckCount++;
                            }
                        }
                    });

                    // 3. APPLY TEXT INPUTS (Cloze / Multianswer / Shortanswer fill-in-the-blanks)
                    const textInputs = Array.from(qEl.querySelectorAll('input[type="text"]'));
                    textInputs.forEach((txt, i) => {
                        if (txt.closest('.sr-only, .accesshide')) return;
                        const blank = this.findBlankRecord(record, txt, i);

                        if (blank && blank.correct && blank.correct.length > 0) {
                            txt.value = blank.correct[0];
                            txt.dispatchEvent(new Event('input', { bubbles: true }));
                            txt.dispatchEvent(new Event('change', { bubbles: true }));
                            txt.style.border = '2px solid #22c55e';
                            txt.style.backgroundColor = '#f0fdf4';

                            if (!txt.parentElement.querySelector('.tk-badge-correct')) {
                                const badge = document.createElement('span');
                                badge.className = 'tk-badge-correct';
                                badge.innerHTML = `${UiModule.Icons.check} <span>Prellenada</span>`;
                                badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                txt.parentElement.appendChild(badge);
                            }
                            filledCount++;
                        } else if (blank && blank.incorrect && blank.incorrect.length > 0) {
                            txt.style.border = '2px solid #ef4444';
                            txt.style.backgroundColor = '#fef2f2';

                            if (!txt.parentElement.querySelector('.tk-badge-wrong')) {
                                const badge = document.createElement('span');
                                badge.className = 'tk-badge-wrong';
                                badge.innerHTML = `${UiModule.Icons.xCircle} <span>Intento anterior: "${blank.incorrect[0]}"</span>`;
                                badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                txt.parentElement.appendChild(badge);
                            }
                            struckCount++;
                        }
                    });

                    // 4. APPLY DRAG AND DROP (ddwtos, ddimageortext, ddmarker)
                    const dropZones = Array.from(qEl.querySelectorAll('.dropzone, .drop.place, span.place, span[class*="place"]')).filter(el => {
                        return !el.classList.contains('draghome') && !el.classList.contains('drag');
                    });
                    dropZones.forEach((dz, i) => {
                        const pMatch = dz.className.match(/\bplace(\d+)\b/);
                        const placeNum = pMatch ? pMatch[1] : (i + 1).toString();
                        const bKey = `dd_p${placeNum}`;
                        const blank = record.blanks?.[bKey] || this.findBlankRecord(record, dz, i);
                        if (!blank) return;

                        const dragChoices = Array.from(qEl.querySelectorAll('.draghome, .drag, [class*="choice"]'));

                        // Case A: Correct choice known
                        if (blank.correct && blank.correct.length > 0) {
                            const targetText = blank.correct[0];
                            const matchChoice = dragChoices.find(c => this.matchOption(this.cleanOptionText(c), targetText));

                            // Update hidden input if present
                            const hiddenInput = qEl.querySelector(`input[name$="_p${placeNum}"], input.place${placeNum}`);
                            if (hiddenInput) {
                                const cMatch = matchChoice?.className.match(/\bchoice(\d+)\b/);
                                const cVal = cMatch ? cMatch[1] : (matchChoice?.dataset.choice || matchChoice?.dataset.dragNo || blank.choiceVal);
                                if (cVal) {
                                    hiddenInput.value = cVal;
                                    hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
                                    hiddenInput.dispatchEvent(new Event('input', { bubbles: true }));
                                }
                            }

                            // Trigger click-to-place / drag-and-drop accessibility events
                            if (matchChoice) {
                                matchChoice.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                                matchChoice.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                                dz.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                                dz.dispatchEvent(new MouseEvent('click', { bubbles: true }));

                                matchChoice.style.opacity = '0.55';
                                matchChoice.style.border = '2px solid #22c55e';
                            }

                            dz.style.border = '2px solid #22c55e';
                            dz.style.backgroundColor = '#f0fdf4';
                            dz.style.borderRadius = '4px';

                            if (!dz.parentElement.querySelector(`.tk-badge-dd-${placeNum}`)) {
                                const badge = document.createElement('span');
                                badge.className = `tk-badge-correct tk-badge-dd-${placeNum}`;
                                badge.innerHTML = `${UiModule.Icons.check} <span>[${targetText}]</span>`;
                                badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                dz.parentElement.appendChild(badge);
                            }
                            filledCount++;
                        }

                        // Case B: Incorrect choice known
                        if (blank.incorrect && blank.incorrect.length > 0) {
                            const wrongText = blank.incorrect[0];
                            const wrongChoice = dragChoices.find(c => this.matchOption(this.cleanOptionText(c), wrongText));

                            if (wrongChoice) {
                                wrongChoice.style.textDecoration = 'line-through 2px #dc2626';
                                wrongChoice.style.color = '#dc2626';
                                wrongChoice.style.background = '#fee2e2';
                                wrongChoice.title = `Incorrecta para casilla ${placeNum} en el intento anterior`;
                            }

                            dz.style.border = '2px dashed #ef4444';
                            dz.style.backgroundColor = '#fef2f2';

                            if (!dz.parentElement.querySelector(`.tk-badge-dd-wrong-${placeNum}`)) {
                                const badge = document.createElement('span');
                                badge.className = `tk-badge-wrong tk-badge-dd-wrong-${placeNum}`;
                                badge.innerHTML = `${UiModule.Icons.xCircle} <span>Casilla ${placeNum}: NO va "${wrongText}"</span>`;
                                badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:6px; display:inline-flex; align-items:center; gap:3px; vertical-align:middle;';
                                dz.parentElement.appendChild(badge);
                            }
                            struckCount++;
                        }
                    });
                });

                this.updatePanelAttemptStats(filledCount, struckCount);
                MatchingHelperModule.observe();
                return { filledCount, struckCount };
            },

            markOptionIncorrect(row, input) {
                if (!row) return;
                if (row.dataset.tkMarkedIncorrect) return;
                row.dataset.tkMarkedIncorrect = 'true';

                const label = row.querySelector('label') || row;
                label.style.textDecoration = 'line-through 2px #dc2626';
                label.style.color = '#991b1b';
                label.style.opacity = '0.65';
                row.style.background = 'rgba(254, 226, 226, 0.4)';
                row.style.borderRadius = '6px';
                row.style.padding = '2px 6px';
                row.style.transition = 'all 0.2s ease';

                if (input && input.checked) {
                    input.checked = false;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                }

                if (!row.querySelector('.tk-badge-wrong')) {
                    const badge = document.createElement('span');
                    badge.className = 'tk-badge-wrong';
                    badge.innerHTML = `${UiModule.Icons.xCircle} <b>Incorrecta</b> (intento previo)`;
                    badge.style.cssText = 'background:#fee2e2; color:#b91c1c; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:8px; display:inline-flex; align-items:center; gap:4px; text-decoration:none; vertical-align:middle;';
                    label.appendChild(badge);
                }

                if (input) {
                    input.addEventListener('click', (e) => {
                        const confirmed = window.confirm('⚠️ ATENCIÓN: Marcaste esta respuesta en el intento anterior y quedó INCORRECTA.\n\n¿Estás seguro de que deseas seleccionarla de nuevo?');
                        if (!confirmed) {
                            e.preventDefault();
                            input.checked = false;
                        }
                    });
                }
            },

            markOptionCorrectAndSelect(row, input) {
                if (!row || !input) return;
                if (row.dataset.tkMarkedCorrect) return;
                row.dataset.tkMarkedCorrect = 'true';

                if (!input.checked) {
                    input.checked = true;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    input.dispatchEvent(new Event('click', { bubbles: true }));
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }

                const label = row.querySelector('label') || row;
                label.style.fontWeight = '600';
                label.style.color = '#15803d';
                row.style.background = '#f0fdf4';
                row.style.border = '1px solid #86efac';
                row.style.borderRadius = '6px';
                row.style.padding = '2px 6px';
                row.style.transition = 'all 0.2s ease';

                if (!row.querySelector('.tk-badge-correct')) {
                    const badge = document.createElement('span');
                    badge.className = 'tk-badge-correct';
                    badge.innerHTML = `${UiModule.Icons.checkCircle} <b>Correcta</b> (prellenada)`;
                    badge.style.cssText = 'background:#dcfce7; color:#15803d; font-size:11px; padding:2px 6px; border-radius:4px; font-weight:500; margin-left:8px; display:inline-flex; align-items:center; gap:4px; vertical-align:middle;';
                    label.appendChild(badge);
                }
            },

            clearQuizData() {
                const quizId = this.getQuizId();
                localStorage.removeItem(`${this.storagePrefix}${quizId}`);
                alert('🗑️ Memoria de respuestas para este quiz eliminada con éxito.');
                window.location.reload();
            },

            getQuizStats() {
                const quizId = this.getQuizId();
                const data = this.getQuizData(quizId);
                let correctCount = 0;
                let incorrectCount = 0;
                let questionCount = 0;
                if (data && data.questions) {
                    questionCount = Object.keys(data.questions).length;
                    Object.values(data.questions).forEach(q => {
                        correctCount += (q.correct || []).length;
                        incorrectCount += (q.incorrect || []).length;
                        if (q.blanks) {
                            Object.values(q.blanks).forEach(b => {
                                correctCount += (b.correct || []).length;
                                incorrectCount += (b.incorrect || []).length;
                            });
                        }
                    });
                }
                const totalItems = correctCount + incorrectCount;
                return { questionCount, correctCount, incorrectCount, totalItems };
            },

            updatePanelReviewStats(data) {
                const statEl = document.getElementById('tk-quiz-review-stats');
                if (!statEl) return;
                const stats = this.getQuizStats();
                const icons = UiModule.Icons;
                statEl.innerHTML = `
                    <div class="tk-card">
                        <div class="tk-stat-header">
                            <span class="tk-stat-title">
                                ${icons.fileText} <b>${stats.questionCount}</b> Preguntas
                            </span>
                            <span class="tk-pill">
                                ${stats.totalItems} casillas / ítems
                            </span>
                        </div>
                        <div class="tk-stat-desc">
                            Total de preguntas y casillas analizadas en la prueba.
                        </div>
                    </div>
                    <div class="tk-stat-list">
                        <div class="tk-stat-item tk-stat-correct">
                            ${icons.checkCircle} <span><b>${stats.correctCount}</b> casillas correctas guardadas</span>
                        </div>
                        <div class="tk-stat-item tk-stat-incorrect">
                            ${icons.xCircle} <span><b>${stats.incorrectCount}</b> casillas a corregir (tachadas)</span>
                        </div>
                    </div>
                `;
            },

            updatePanelAttemptStats(filledCount, struckCount) {
                const statEl = document.getElementById('tk-quiz-attempt-stats');
                if (!statEl) return;
                const stats = this.getQuizStats();
                const icons = UiModule.Icons;

                if (stats.questionCount === 0) {
                    const section = statEl.closest('.tk-section');
                    if (section) {
                        section.innerHTML = `
                            <label class="tk-label">${icons.brain} Asistente de Quiz (Intento)</label>
                            <div class="tk-stat-desc" style="margin-bottom:4px;">
                                Sin respuestas memorizadas para este examen. Debes revisar un intento anterior para guardarlas.
                            </div>
                        `;
                    }
                    return;
                }

                statEl.innerHTML = `
                    <div class="tk-card">
                        <div class="tk-stat-header">
                            <span class="tk-stat-title">
                                ${icons.fileText} <b>${stats.questionCount}</b> Preguntas
                            </span>
                            <span class="tk-pill">
                                ${stats.totalItems} casillas / ítems
                            </span>
                        </div>
                        <div class="tk-stat-desc">
                            Respuestas aplicadas de intentos anteriores.
                        </div>
                    </div>
                    <div class="tk-stat-list">
                        <div class="tk-stat-item tk-stat-correct">
                            ${icons.checkCircle} <span><b>${filledCount}</b> casillas prellenadas automáticamente</span>
                        </div>
                        <div class="tk-stat-item tk-stat-incorrect">
                            ${icons.xCircle} <span><b>${struckCount}</b> opciones incorrectas tachadas</span>
                        </div>
                    </div>
                `;
            },

            formatQuestionForCopy(qEl) {
                if (!qEl) return '';
                const qNo = qEl.querySelector('.info .no, .info .qno')?.innerText?.trim() || 'Pregunta';

                const formulation = qEl.querySelector('.content .formulation') || qEl.querySelector('.content');
                if (!formulation) return '';
                const clone = formulation.cloneNode(true);

                clone.querySelectorAll('script, style, .sr-only, .accesshide, .questionflag, .tk-badge-correct, .tk-badge-wrong, .tk-badge-review-correct, .tk-badge-review-incorrect, .tk-badge-deduced, .tk-audio-dl-btn, .tk-btn-copy-q').forEach(n => n.remove());

                const isPlaceholder = (text) => {
                    if (!text) return true;
                    const t = text.trim();
                    return /^(elegir|choose|seleccionar|select|\-\-\-)\b/i.test(t) || t === '___';
                };

                // Replace selects with [valor] & extract options
                const origSelects = formulation.querySelectorAll('select');
                const cloneSelects = clone.querySelectorAll('select');
                const selectOptionGroups = [];

                origSelects.forEach((oSel, i) => {
                    const selectedOpt = oSel?.options[oSel.selectedIndex];
                    const rawVal = selectedOpt?.text?.trim() || oSel?.value || '';
                    const val = isPlaceholder(rawVal) ? '___' : rawVal;
                    const cSel = cloneSelects[i];
                    if (cSel) {
                        const span = document.createElement('span');
                        span.textContent = ` [${val}] `;
                        cSel.replaceWith(span);
                    }

                    const opts = Array.from(oSel.options)
                        .map(o => o.text?.trim())
                        .filter(t => t && !isPlaceholder(t));
                    if (opts.length > 0) {
                        selectOptionGroups.push({ index: i + 1, options: opts });
                    }
                });

                let optionsText = '';
                if (selectOptionGroups.length > 0) {
                    const firstOpts = selectOptionGroups[0].options;
                    const firstStr = JSON.stringify(firstOpts);
                    const allSame = selectOptionGroups.every(g => JSON.stringify(g.options) === firstStr);

                    if (allSame) {
                        optionsText = '\nOpciones disponibles:\n' + firstOpts.map(opt => `  • ${opt}`).join('\n');
                    } else {
                        optionsText = '\nOpciones por casilla:\n' + selectOptionGroups.map(g => `  [Casilla ${g.index}]: ${g.options.join(' | ')}`).join('\n');
                    }
                }

                // Replace text inputs with [valor]
                const origInputs = formulation.querySelectorAll('input[type="text"]');
                const cloneInputs = clone.querySelectorAll('input[type="text"]');
                cloneInputs.forEach((cInp, i) => {
                    const oInp = origInputs[i];
                    const val = oInp?.value?.trim() || '___';
                    const span = document.createElement('span');
                    span.textContent = ` [${val}] `;
                    cInp.replaceWith(span);
                });

                // Replace drop zones with [valor] & extract draggable options if available
                const origDrops = formulation.querySelectorAll('.dropzone, .drop.place, span[class*="place"]');
                const cloneDrops = clone.querySelectorAll('.dropzone, .drop.place, span[class*="place"]');
                cloneDrops.forEach((cDrp, i) => {
                    const oDrp = origDrops[i];
                    const val = oDrp?.innerText?.trim() || '___';
                    const span = document.createElement('span');
                    span.textContent = ` [${val}] `;
                    cDrp.replaceWith(span);
                });

                if (selectOptionGroups.length === 0 && origDrops.length > 0) {
                    const dragItems = Array.from(formulation.querySelectorAll('.draghome, .drag, [class*="dragitem"]'))
                        .map(el => this.getOptionCopyText(el))
                        .filter(t => t && t.length > 0);
                    const uniqueDragItems = Array.from(new Set(dragItems));
                    if (uniqueDragItems.length > 0) {
                        clone.querySelectorAll('.drags, .draghomes, .dragitems, .draghome, .drag').forEach(n => n.remove());
                        optionsText = '\nOpciones disponibles (arrastrables):\n' + uniqueDragItems.map(opt => `  • ${opt}`).join('\n');
                    }
                }

                // Format choices for multichoice / truefalse
                const origAnswers = formulation.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]');
                if (origAnswers.length > 0) {
                    const answerBlock = clone.querySelector('.answer');
                    if (answerBlock) {
                        const isReview = window.location.href.includes('/mod/quiz/review.php');
                        let choiceText = '\nOpciones:';
                        origAnswers.forEach(ans => {
                            const row = ans.closest('div[class*="r"], .form-check, li, tr') || ans.parentElement;
                            const optText = this.getOptionCopyText(row);
                            const isChecked = ans.checked || ans.hasAttribute('checked');
                            const marker = (isReview && isChecked) ? '[X]' : '[ ]';
                            choiceText += `\n  ${marker} ${optText}`;
                        });
                        answerBlock.innerText = choiceText;
                    }
                }

                const rightAnswer = qEl.querySelector('.rightanswer')?.innerText?.trim();

                let output = `${qNo}\n\n`;
                output += `${clone.innerText.trim()}\n`;
                if (optionsText) {
                    output += `${optionsText}\n`;
                }
                if (rightAnswer) {
                    output += `\n${rightAnswer}\n`;
                }
                return output;
            },

            copyAllQuizContent() {
                const questions = document.querySelectorAll('.que');
                if (questions.length === 0) {
                    alert('No se detectaron preguntas en esta página para copiar.');
                    return;
                }
                const title = document.querySelector('#page-header h1, .page-header-headings h1, h1, h2')?.innerText?.trim() || 'Examen';
                let fullText = `${title}\n\n`;

                questions.forEach(qEl => {
                    fullText += this.formatQuestionForCopy(qEl) + `\n\n`;
                });

                navigator.clipboard.writeText(fullText).then(() => {
                    alert(`📋 ¡Listo! Se copiaron ${questions.length} preguntas al portapapeles con todas sus respuestas y valores.`);
                }).catch(() => {
                    const textarea = document.createElement('textarea');
                    textarea.value = fullText;
                    document.body.appendChild(textarea);
                    textarea.select();
                    document.execCommand('copy');
                    textarea.remove();
                    alert(`📋 ¡Listo! Se copiaron ${questions.length} preguntas al portapapeles.`);
                });
            },

            injectQuestionCopyButtons() {
                const questions = document.querySelectorAll('.que');
                questions.forEach(qEl => {
                    const info = qEl.querySelector('.info');
                    if (!info || info.querySelector('.tk-btn-copy-q')) return;

                    const copyBtn = document.createElement('button');
                    copyBtn.className = 'tk-btn-copy-q';
                    copyBtn.type = 'button';
                    copyBtn.innerHTML = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:3px;"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                        <span>Copiar</span>
                    `;
                    copyBtn.title = 'Copiar esta pregunta completa con sus valores al portapapeles';
                    copyBtn.style.cssText = `
                        display: inline-flex; align-items: center; justify-content: center;
                        height: 24px; padding: 0 8px; font-size: 11px; font-weight: 500;
                        color: #475569; background: #ffffff; border: 1px solid #cbd5e1;
                        border-radius: 6px; cursor: pointer; margin-top: 6px; font-family: inherit;
                        transition: all 0.15s ease; width: 100%; box-sizing: border-box;
                    `;
                    copyBtn.onmouseenter = () => { copyBtn.style.background = '#f1f5f9'; copyBtn.style.color = '#0f172a'; };
                    copyBtn.onmouseleave = () => { copyBtn.style.background = '#ffffff'; copyBtn.style.color = '#475569'; };

                    copyBtn.onclick = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const text = this.formatQuestionForCopy(qEl);
                        navigator.clipboard.writeText(text).then(() => {
                            copyBtn.innerHTML = `
                                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:3px;"><polyline points="20 6 9 17 4 12"/></svg>
                                <span>¡Copiada!</span>
                            `;
                            setTimeout(() => {
                                copyBtn.innerHTML = `
                                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:3px;"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                                    <span>Copiar</span>
                                `;
                            }, 1500);
                        });
                    };

                    info.appendChild(copyBtn);
                });
            }
        };

        const MatchingHelperModule = {
            normalize(text) {
                return (text || '')
                    .toLowerCase()
                    .replace(/\s+/g, ' ')
                    .replace(/^[⛔🚫❌]\s*/, '')
                    .replace(/\s*\(ya\s*(usado|seleccionado).*?\)$/i, '')
                    .trim();
            },

            isPlaceholder(opt) {
                if (!opt) return true;
                const v = String(opt.value ?? '').trim();
                const t = this.normalize(opt.dataset?.origText || opt.text || '');
                return v === '' || v === '0' || /^(elegir|choose|seleccionar|select|\-\-\-)\b/i.test(t);
            },

            isBooleanSelect(sel) {
                const realOpts = Array.from(sel.options).filter(o => !this.isPlaceholder(o));
                if (realOpts.length === 0 || realOpts.length > 3) return false;
                return realOpts.every(o => {
                    const t = this.normalize(o.dataset?.origText || o.text || '');
                    return /^(true|false|verdadero|falso|si|sí|no|yes|v|f)$/i.test(t);
                });
            },

            restoreQuestion(qEl) {
                if (!qEl) return;
                const selects = Array.from(qEl.querySelectorAll('select'));
                selects.forEach(sel => {
                    if (sel._tkAllOptions && sel._tkAllOptions.length > 0) {
                        sel._tkAllOptions.forEach(opt => {
                            if (opt && opt.parentElement !== sel) {
                                const origIdx = parseInt(opt.dataset.origIndex, 10);
                                let nextSibling = null;
                                for (let j = origIdx + 1; j < sel._tkAllOptions.length; j++) {
                                    const candidate = sel._tkAllOptions[j];
                                    if (candidate && candidate.parentElement === sel) {
                                        nextSibling = candidate;
                                        break;
                                    }
                                }
                                sel.insertBefore(opt, nextSibling);
                            }
                            opt.disabled = false;
                            opt.hidden = false;
                            if (opt.dataset?.origText) opt.text = opt.dataset.origText;
                        });
                    }
                });
            },

            initQuestion(qEl) {
                if (!qEl) return;
                const allSelects = Array.from(qEl.querySelectorAll('select'));
                if (allSelects.length < 2) return;

                // Exclude boolean (True/False) selects from deduplication
                const selects = allSelects.filter(sel => !this.isBooleanSelect(sel));
                if (selects.length < 2) return;

                // Determine if repetition is required mathematically (e.g. 10 blanks, only 3 options)
                const firstRealOpts = Array.from(selects[0].options).filter(o => !this.isPlaceholder(o));
                const mustRepeat = firstRealOpts.length > 0 && firstRealOpts.length < selects.length;

                if (!qEl.dataset.tkNoRepeat) {
                    qEl.dataset.tkNoRepeat = mustRepeat ? 'false' : 'true';
                }

                // Cache original options reference, text and index
                selects.forEach(sel => {
                    if (!sel._tkAllOptions) {
                        sel._tkAllOptions = Array.from(sel.options).map((opt, idx) => {
                            if (!opt.dataset.origText) opt.dataset.origText = opt.text.trim();
                            opt.dataset.origValue = opt.value;
                            opt.dataset.origIndex = idx;
                            return opt;
                        });
                    }
                });

                let isSyncing = false;
                const sync = () => {
                    if (isSyncing) return;
                    if (qEl.dataset.tkNoRepeat === 'false') {
                        this.restoreQuestion(qEl);
                        return;
                    }
                    isSyncing = true;
                    try {
                        // 1. Collect all non-placeholder options selected across all dropdowns in this question
                        const usedEntries = [];
                        selects.forEach(sel => {
                            const opt = sel.options[sel.selectedIndex];
                            if (opt && !this.isPlaceholder(opt)) {
                                const val = String(sel.value || '').trim();
                                const normText = this.normalize(opt.dataset?.origText || opt.text);
                                usedEntries.push({ sel, value: val, normText });
                            }
                        });

                        // 2. For each select, remove options picked elsewhere; restore options no longer picked
                        selects.forEach(sel => {
                            const otherUsedValues = new Set();
                            const otherUsedTexts = new Set();

                            usedEntries.forEach(entry => {
                                if (entry.sel !== sel) {
                                    if (entry.value) otherUsedValues.add(entry.value);
                                    if (entry.normText) otherUsedTexts.add(entry.normText);
                                }
                            });

                            const currentVal = String(sel.value || '').trim();

                            (sel._tkAllOptions || []).forEach(opt => {
                                if (this.isPlaceholder(opt)) return; // Keep "Elegir..." always visible

                                const optVal = String(opt.value || '').trim();
                                const optNormText = this.normalize(opt.dataset?.origText || opt.text);

                                const isSelectedHere = (optVal === currentVal && currentVal !== '' && currentVal !== '0');
                                const isUsedElsewhere = otherUsedValues.has(optVal) || otherUsedTexts.has(optNormText);

                                if (isUsedElsewhere && !isSelectedHere) {
                                    // Physically remove option from dropdown so user cannot see or pick it
                                    if (opt.parentElement === sel) {
                                        sel.removeChild(opt);
                                    }
                                } else {
                                    // Restore option at its original position if it was removed
                                    if (opt.parentElement !== sel) {
                                        const origIdx = parseInt(opt.dataset.origIndex, 10);
                                        let nextSibling = null;
                                        for (let j = origIdx + 1; j < sel._tkAllOptions.length; j++) {
                                            const candidate = sel._tkAllOptions[j];
                                            if (candidate && candidate.parentElement === sel) {
                                                nextSibling = candidate;
                                                break;
                                            }
                                        }
                                        sel.insertBefore(opt, nextSibling);
                                    }
                                    opt.disabled = false;
                                    opt.hidden = false;
                                    opt.text = opt.dataset.origText;
                                }
                            });
                        });
                    } finally {
                        isSyncing = false;
                    }
                };

                // Inject per-question toggle button in .info
                const infoContainer = qEl.querySelector('.info') || qEl.querySelector('.content') || qEl;
                let toggleBtn = infoContainer.querySelector('.tk-btn-toggle-norepeat');
                if (!toggleBtn) {
                    toggleBtn = document.createElement('button');
                    toggleBtn.className = 'tk-btn-toggle-norepeat';
                    toggleBtn.type = 'button';
                    toggleBtn.style.cssText = `
                        display: inline-flex; align-items: center; justify-content: center;
                        height: 24px; min-height: 24px; padding: 0 4px; font-size: 10.5px; font-weight: 500;
                        border-radius: 6px; cursor: pointer; margin-top: 4px; font-family: inherit;
                        transition: all 0.15s ease; width: 100%; box-sizing: border-box; text-align: center;
                        white-space: nowrap; line-height: 1; overflow: hidden;
                    `;

                    toggleBtn.onclick = (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const current = qEl.dataset.tkNoRepeat === 'true';
                        const next = !current;
                        qEl.dataset.tkNoRepeat = next ? 'true' : 'false';
                        updateBtnUi();
                        if (next) {
                            sync();
                        } else {
                            this.restoreQuestion(qEl);
                        }
                    };

                    infoContainer.appendChild(toggleBtn);
                }

                const updateBtnUi = () => {
                    if (!toggleBtn) return;
                    const isNoRepeat = qEl.dataset.tkNoRepeat === 'true';
                    if (isNoRepeat) {
                        toggleBtn.innerHTML = `
                            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:3px; flex-shrink:0;"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                            <span>No repetir</span>
                        `;
                        toggleBtn.style.background = '#eff6ff';
                        toggleBtn.style.border = '1px solid #93c5fd';
                        toggleBtn.style.color = '#1d4ed8';
                        toggleBtn.title = 'Modo actual: No repetir. Clic para PERMITIR repetir opciones en esta pregunta';
                    } else {
                        toggleBtn.innerHTML = `
                            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:3px; flex-shrink:0;"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21h5v-5"/></svg>
                            <span>Repetir</span>
                        `;
                        toggleBtn.style.background = '#f8fafc';
                        toggleBtn.style.border = '1px solid #cbd5e1';
                        toggleBtn.style.color = '#475569';
                        toggleBtn.title = 'Modo actual: Repetir permitido. Clic para NO permitir repetir opciones en esta pregunta';
                    }
                };

                updateBtnUi();

                // Bind events to each select exactly once
                selects.forEach(sel => {
                    if (!sel.dataset.tkMatchingBound) {
                        sel.dataset.tkMatchingBound = 'true';
                        sel.addEventListener('change', sync);
                        sel.addEventListener('input', sync);
                        sel.addEventListener('focus', sync);
                        sel.addEventListener('mousedown', sync);
                    }
                });

                // Initial sync
                sync();
            },

            restoreAll() {
                try {
                    document.querySelectorAll('select').forEach(sel => {
                        if (sel._tkAllOptions && sel._tkAllOptions.length > 0) {
                            sel._tkAllOptions.forEach(opt => {
                                if (opt && opt.parentElement !== sel) {
                                    sel.appendChild(opt);
                                }
                            });
                        }
                    });
                } catch (e) {
                    // ignore
                }
            },

            observe() {
                const scan = () => {
                    const questions = document.querySelectorAll('.que');
                    questions.forEach(qEl => this.initQuestion(qEl));
                };

                scan();
                setTimeout(scan, 500);
                setTimeout(scan, 1500);

                if (!window._tkRestoreBound) {
                    window._tkRestoreBound = true;
                    window.addEventListener('beforeunload', () => this.restoreAll());
                    document.querySelectorAll('form').forEach(form => {
                        form.addEventListener('submit', () => this.restoreAll());
                    });
                }
            }
        };

        const AudioModule = {
            injectDownloadButtons() {
                const audioEls = document.querySelectorAll('audio, .video-js.vjs-audio, .mediaplugin_audio, [data-region*="mediaplugin"]');
                audioEls.forEach(audioContainer => {
                    if (audioContainer.dataset.tkAudioDlInjected) return;

                    let audioSrc = '';
                    if (audioContainer.tagName === 'AUDIO') {
                        audioSrc = audioContainer.src || audioContainer.currentSrc || audioContainer.querySelector('source')?.src;
                    } else {
                        const audio = audioContainer.querySelector('audio');
                        audioSrc = audio?.src || audio?.currentSrc || audio?.querySelector('source')?.src;
                        if (!audioSrc) {
                            const a = audioContainer.querySelector('a[href*=".mp3"], a[href*="pluginfile.php"]');
                            audioSrc = a?.href;
                        }
                    }

                    if (!audioSrc) return;
                    audioContainer.dataset.tkAudioDlInjected = 'true';

                    const targetContainer = audioContainer.closest('.video-js, .mediaplugin, .mediaplugin_audio') || audioContainer;

                    let filename = 'audio.mp3';
                    try {
                        const u = new URL(audioSrc, window.location.href);
                        const parts = u.pathname.split('/');
                        const last = parts[parts.length - 1];
                        if (last && (last.endsWith('.mp3') || last.endsWith('.m4a') || last.endsWith('.wav') || last.endsWith('.ogg'))) {
                            filename = decodeURIComponent(last);
                        }
                    } catch (e) { /* noop */ }

                    const dlBtn = document.createElement('button');
                    dlBtn.className = 'tk-audio-dl-btn';
                    dlBtn.type = 'button';
                    dlBtn.title = 'Descargar este archivo de audio MP3';
                    dlBtn.innerHTML = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        <span>Descargar MP3</span>
                    `;
                    dlBtn.style.cssText = `
                        display: inline-flex; align-items: center; justify-content: center;
                        height: 28px; padding: 0 10px; font-size: 11px; font-weight: 600;
                        color: #0f172a; background: #f1f5f9; border: 1px solid #cbd5e1;
                        border-radius: 6px; cursor: pointer; margin: 6px 0; transition: all 0.15s ease;
                        font-family: inherit; vertical-align: middle;
                    `;
                    dlBtn.onmouseenter = () => { dlBtn.style.background = '#e2e8f0'; dlBtn.style.borderColor = '#94a3b8'; };
                    dlBtn.onmouseleave = () => { dlBtn.style.background = '#f1f5f9'; dlBtn.style.borderColor = '#cbd5e1'; };

                    dlBtn.onclick = async (e) => {
                        e.preventDefault();
                        dlBtn.innerHTML = `
                            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px; animation: spin 1s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                            <span>Descargando...</span>
                        `;
                        try {
                            const response = await fetch(audioSrc, { credentials: 'include' });
                            const blob = await response.blob();
                            const blobUrl = URL.createObjectURL(blob);
                            const tempA = document.createElement('a');
                            tempA.href = blobUrl;
                            tempA.download = filename;
                            document.body.appendChild(tempA);
                            tempA.click();
                            tempA.remove();
                            setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
                            dlBtn.innerHTML = `
                                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px;"><polyline points="20 6 9 17 4 12"/></svg>
                                <span>¡Descargado!</span>
                            `;
                            setTimeout(() => {
                                dlBtn.innerHTML = `
                                    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; margin-right:4px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                                    <span>Descargar MP3</span>
                                `;
                            }, 2000);
                        } catch (err) {
                            window.open(audioSrc, '_blank');
                            dlBtn.innerHTML = `<span>Descargar MP3</span>`;
                        }
                    };

                    const parent = targetContainer.parentElement;
                    if (parent) {
                        const wrapperDiv = document.createElement('div');
                        wrapperDiv.style.cssText = 'display:flex; align-items:center; gap:8px; margin: 4px 0 8px 0;';
                        wrapperDiv.appendChild(dlBtn);
                        targetContainer.insertAdjacentElement('afterend', wrapperDiv);
                    }
                });
            },

            observe() {
                this.injectDownloadButtons();
                let count = 0;
                const interval = setInterval(() => {
                    this.injectDownloadButtons();
                    count++;
                    if (count > 10) clearInterval(interval);
                }, 1000);
            }
        };

        const GradeSimulatorModule = {
            storageKey: 'moodle_toolkit_grade_sim_enabled',
            items: [],
            totalRow: null,
            totalGradeCell: null,
            totalOrigHtml: '',
            courseMin: 0,
            courseMax: 50,
            initialized: false,

            isEnabled() {
                try { return localStorage.getItem(this.storageKey) === 'true'; } catch (e) { return false; }
            },

            setEnabled(enabled) {
                try { localStorage.setItem(this.storageKey, enabled ? 'true' : 'false'); } catch (e) { /* noop */ }
                const controls = document.getElementById('tk-grade-sim-controls');
                const offMsg = document.getElementById('tk-grade-sim-off-msg');
                if (controls) controls.style.display = enabled ? 'block' : 'none';
                if (offMsg) offMsg.style.display = enabled ? 'none' : 'block';

                if (enabled) {
                    this.init();
                } else {
                    this.disable();
                }
            },

            disable() {
                if (!this.initialized) return;
                this.items.forEach(item => {
                    if (item.gradeCell && item.gradeCell.dataset.tkOrigHtml !== undefined) {
                        item.gradeCell.innerHTML = item.gradeCell.dataset.tkOrigHtml;
                    }
                    if (item.contribCell && item.contribCell.dataset.tkOrigHtml !== undefined) {
                        item.contribCell.innerHTML = item.contribCell.dataset.tkOrigHtml;
                    }
                });
                if (this.totalGradeCell && this.totalOrigHtml) {
                    this.totalGradeCell.innerHTML = this.totalOrigHtml;
                }
                this.items = [];
                this.initialized = false;
            },

            parseNum(text) {
                if (!text) return null;
                const clean = text.replace(/[^\d.,-]/g, '').trim();
                if (!clean || clean === '-' || clean === '–') return null;
                const normalized = clean.includes(',') && !clean.includes('.')
                    ? clean.replace(',', '.')
                    : clean.replace(/,/g, '');
                const n = parseFloat(normalized);
                return isNaN(n) ? null : n;
            },

            parseRange(text) {
                if (!text) return { min: 0, max: 50 };
                const matches = text.match(/[\d.,]+/g);
                if (matches && matches.length >= 2) {
                    const min = this.parseNum(matches[0]) ?? 0;
                    const max = this.parseNum(matches[1]) ?? 50;
                    return { min, max: max > min ? max : 50 };
                }
                return { min: 0, max: 50 };
            },

            formatNum(num) {
                return num.toFixed(2).replace('.', ',');
            },

            init() {
                if (this.initialized) return;
                const table = document.querySelector('table.user-grade');
                if (!table) return;

                const headerRow = table.querySelector('thead tr') || table.querySelector('tr');
                if (!headerRow) return;

                const headers = Array.from(headerRow.children).map(th => (th.innerText || '').toLowerCase().trim());
                const weightIdx = headers.findIndex(h => h.includes('ponderaci') || h.includes('weight'));
                const gradeIdx = headers.findIndex(h => (h.includes('calificaci') || h.includes('grade')) && !h.includes('item') && !h.includes('ítem'));
                const rangeIdx = headers.findIndex(h => h.includes('rango') || h.includes('range'));
                const contribIdx = headers.findIndex(h => h.includes('aporta') || h.includes('contribution'));

                if (gradeIdx === -1 || weightIdx === -1) return;

                this.items = [];
                this.totalRow = null;
                this.totalGradeCell = null;

                const rows = Array.from(table.querySelectorAll('tbody tr, tr'));
                rows.forEach(row => {
                    if (row === headerRow) return;
                    const cells = Array.from(row.children).filter(el => el.tagName === 'TH' || el.tagName === 'TD');
                    if (cells.length <= gradeIdx) return;

                    const firstCellText = (cells[0]?.innerText || '').toLowerCase();
                    const isCourseTotal = row.classList.contains('coursetotal') ||
                        firstCellText.includes('total del curso') ||
                        firstCellText.includes('course total') ||
                        firstCellText.includes('cálculo total');

                    if (isCourseTotal) {
                        this.totalRow = row;
                        this.totalGradeCell = cells[gradeIdx];
                        this.totalOrigHtml = this.totalGradeCell.innerHTML;
                        if (rangeIdx !== -1 && cells[rangeIdx]) {
                            const r = this.parseRange(cells[rangeIdx].innerText);
                            this.courseMin = r.min;
                            this.courseMax = r.max;
                        }
                        return;
                    }

                    if (row.classList.contains('cat') || row.classList.contains('baggb')) return;

                    const weightVal = this.parseNum(cells[weightIdx]?.innerText);
                    if (weightVal === null) return;

                    const range = (rangeIdx !== -1 && cells[rangeIdx])
                        ? this.parseRange(cells[rangeIdx].innerText)
                        : { min: 0, max: 50 };

                    const gradeCell = cells[gradeIdx];
                    const contribCell = (contribIdx !== -1 && cells[contribIdx]) ? cells[contribIdx] : null;
                    const origGrade = this.parseNum(gradeCell.innerText);

                    gradeCell.dataset.tkOrigHtml = gradeCell.innerHTML;
                    if (contribCell) contribCell.dataset.tkOrigHtml = contribCell.innerHTML;

                    const input = document.createElement('input');
                    input.type = 'number';
                    input.className = 'tk-grade-sim-input';
                    input.min = String(range.min);
                    input.max = String(range.max);
                    input.step = range.max <= 10 ? '0.1' : '0.5';
                    input.placeholder = origGrade === null ? 'Pendiente' : '';
                    if (origGrade !== null) input.value = String(origGrade);

                    input.style.cssText = `
                        width: 76px; height: 28px; padding: 2px 6px; border: 1.5px solid ${origGrade === null ? '#f59e0b' : '#cbd5e1'};
                        border-radius: 6px; font-size: 13px; font-weight: 600; text-align: center;
                        background: ${origGrade === null ? '#fffbeb' : '#ffffff'}; color: #0f172a;
                        outline: none; transition: all 0.15s ease;
                    `;

                    const realHint = document.createElement('div');
                    realHint.className = 'tk-grade-sim-hint';
                    realHint.style.cssText = 'font-size: 10px; color: #64748b; margin-top: 2px; text-align: center;';
                    realHint.textContent = origGrade !== null ? `Real: ${this.formatNum(origGrade)}` : 'Sin calificar';

                    gradeCell.innerHTML = '';
                    const wrap = document.createElement('div');
                    wrap.style.cssText = 'display: inline-flex; flex-direction: column; align-items: center;';
                    wrap.appendChild(input);
                    wrap.appendChild(realHint);
                    gradeCell.appendChild(wrap);

                    const item = {
                        weight: weightVal,
                        min: range.min,
                        max: range.max,
                        origGrade,
                        input,
                        gradeCell,
                        contribCell
                    };

                    input.addEventListener('input', () => {
                        this.updateInputStyle(item);
                        this.recalculate();
                    });

                    this.items.push(item);
                });

                if (this.items.length > 0) {
                    this.initialized = true;
                    const targetInput = document.getElementById('tk-sim-target');
                    if (targetInput && !targetInput.dataset.tkEdited) {
                        const passing = this.courseMin + 0.6 * (this.courseMax - this.courseMin);
                        targetInput.value = Number.isInteger(passing) ? String(passing) : passing.toFixed(1);
                        targetInput.max = String(this.courseMax);
                        targetInput.min = String(this.courseMin);
                    }
                    const fillInput = document.getElementById('tk-sim-fill-val');
                    if (fillInput && !fillInput.dataset.tkEdited) {
                        const defaultFill = this.courseMax >= 10 ? 40 : 4;
                        fillInput.value = String(defaultFill);
                        fillInput.max = String(this.courseMax);
                        fillInput.min = String(this.courseMin);
                    }
                    this.recalculate();
                }
            },

            updateInputStyle(item) {
                const raw = item.input.value.trim();
                const val = raw === '' ? null : parseFloat(raw);
                const isModified = val !== item.origGrade;
                if (isModified) {
                    item.input.style.borderColor = '#2563eb';
                    item.input.style.backgroundColor = '#eff6ff';
                } else if (val === null) {
                    item.input.style.borderColor = '#f59e0b';
                    item.input.style.backgroundColor = '#fffbeb';
                } else {
                    item.input.style.borderColor = '#cbd5e1';
                    item.input.style.backgroundColor = '#ffffff';
                }
            },

            recalculate() {
                if (!this.initialized) return;

                let totalContribPct = 0;
                let totalWeight = 0;
                let evaluatedWeight = 0;
                let pendingWeight = 0;
                let anyModified = false;

                this.items.forEach(item => {
                    const raw = item.input.value.trim();
                    let val = raw === '' ? null : parseFloat(raw);
                    if (val !== null && isNaN(val)) val = null;
                    if (val !== item.origGrade) anyModified = true;

                    totalWeight += item.weight;

                    let contrib = 0;
                    if (val !== null) {
                        const clamped = Math.min(item.max, Math.max(item.min, val));
                        contrib = ((clamped - item.min) / (item.max - item.min)) * item.weight;
                        evaluatedWeight += item.weight;
                    } else {
                        pendingWeight += item.weight;
                    }
                    totalContribPct += contrib;

                    if (item.contribCell) {
                        if (anyModified || val !== item.origGrade) {
                            item.contribCell.innerHTML = `<span style="font-weight:600; color:${val !== item.origGrade ? '#2563eb' : 'inherit'};">${this.formatNum(contrib)} %</span>`;
                        } else if (item.contribCell.dataset.tkOrigHtml) {
                            item.contribCell.innerHTML = item.contribCell.dataset.tkOrigHtml;
                        }
                    }
                });

                const denom = totalWeight > 100.5 ? totalWeight : 100;
                const courseTotal = this.courseMin + (totalContribPct / denom) * (this.courseMax - this.courseMin);
                const passingGrade = this.courseMin + 0.6 * (this.courseMax - this.courseMin);
                const isPassing = courseTotal >= passingGrade;

                if (this.totalGradeCell) {
                    if (anyModified) {
                        this.totalGradeCell.innerHTML = `
                            <span style="font-weight:700; font-size:14px; color:${isPassing ? '#15803d' : '#dc2626'};">
                                ${this.formatNum(courseTotal)}
                            </span>
                            <span style="background:#dbeafe; color:#1d4ed8; font-size:10px; padding:1px 6px; border-radius:4px; font-weight:600; margin-left:6px;">
                                Simulada
                            </span>`;
                    } else if (this.totalOrigHtml) {
                        this.totalGradeCell.innerHTML = this.totalOrigHtml;
                    }
                }

                const summaryEl = document.getElementById('tk-grade-sim-summary');
                if (summaryEl) {
                    const targetInput = document.getElementById('tk-sim-target');
                    const targetVal = targetInput ? parseFloat(targetInput.value) : passingGrade;
                    const target = isNaN(targetVal) ? passingGrade : targetVal;

                    let neededHtml = '';
                    if (pendingWeight > 0) {
                        const neededPct = ((target - this.courseMin) / (this.courseMax - this.courseMin)) * denom - totalContribPct;
                        const neededGrade = this.courseMin + (neededPct / pendingWeight) * (this.courseMax - this.courseMin);
                        if (neededGrade <= this.courseMin) {
                            neededHtml = `<div style="color:#15803d; font-weight:600; margin-top:4px;">✅ Ya alcanzaste la meta (${this.formatNum(target)})</div>`;
                        } else if (neededGrade > this.courseMax) {
                            neededHtml = `<div style="color:#dc2626; font-weight:600; margin-top:4px;">⚠️ Necesitas <b>${this.formatNum(neededGrade)}</b> en lo pendiente (${this.formatNum(pendingWeight)}%) — supera el máximo (${this.courseMax})</div>`;
                        } else {
                            neededHtml = `<div style="color:#b45309; font-weight:600; margin-top:4px;">🎯 Necesitas <b>${this.formatNum(neededGrade)}</b> en lo pendiente (${this.formatNum(pendingWeight)}%)</div>`;
                        }
                    } else {
                        neededHtml = `<div style="color:#475569; margin-top:4px;">ℹ️ No hay notas pendientes (100% evaluado/simulado).</div>`;
                    }

                    summaryEl.innerHTML = `
                        <div style="display:flex; align-items:baseline; justify-content:space-between; margin-bottom:4px;">
                            <span style="font-size:12px; color:#64748b;">Definitiva:</span>
                            <span style="font-size:18px; font-weight:700; color:${isPassing ? '#16a34a' : '#dc2626'};">
                                ${this.formatNum(courseTotal)} <span style="font-size:12px; font-weight:500; color:#64748b;">/ ${this.courseMax}</span>
                            </span>
                        </div>
                        <div style="font-size:11px; color:#64748b; display:flex; justify-content:space-between;">
                            <span>Evaluado: <b>${this.formatNum(evaluatedWeight)}%</b></span>
                            <span>Pendiente: <b>${this.formatNum(pendingWeight)}%</b></span>
                        </div>
                        <div style="font-size:11px; line-height:1.35;">${neededHtml}</div>
                    `;
                }
            },

            fillEmpty(val) {
                const num = parseFloat(val);
                if (isNaN(num)) return;
                this.items.forEach(item => {
                    if (item.input.value.trim() === '') {
                        const clamped = Math.min(item.max, Math.max(item.min, num));
                        item.input.value = String(clamped);
                        this.updateInputStyle(item);
                    }
                });
                this.recalculate();
            },

            reset() {
                this.items.forEach(item => {
                    item.input.value = item.origGrade !== null ? String(item.origGrade) : '';
                    this.updateInputStyle(item);
                    if (item.contribCell && item.contribCell.dataset.tkOrigHtml) {
                        item.contribCell.innerHTML = item.contribCell.dataset.tkOrigHtml;
                    }
                });
                this.recalculate();
            }
        };

        const PageDetector = {
            detect() {
                if (isStandaloneMediaOrDocument()) {
                    return {
                        needsTimer: false,
                        hasScorm: false,
                        hasSurveys: false,
                        isLessonPage: false,
                        isQuizReview: false,
                        isQuizAttempt: false,
                        isQuizView: false,
                        isMoodleQuiz: false,
                        isGradeReport: false
                    };
                }

                const fullBodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
                const lowerBodyText = fullBodyText.toLowerCase();
                const currentUrl = window.location.href;

                const isQuizReview = currentUrl.includes('/mod/quiz/review.php');
                const isQuizAttempt = currentUrl.includes('/mod/quiz/attempt.php') || currentUrl.includes('/mod/quiz/processattempt.php');
                const isQuizView = currentUrl.includes('/mod/quiz/view.php');
                const isMoodleQuiz = currentUrl.includes('/mod/quiz/');

                const isActivityCompleted = /hecho\s*:/i.test(fullBodyText) ||
                    lowerBodyText.includes('completado') ||
                    document.querySelector('.completion-icon, [title*="Hecho"], .badge-success') !== null;

                const hasScormApi = ScormModule.findApi(window) !== null;
                const hasScorm = !isMoodleQuiz && (
                    currentUrl.includes('/mod/scorm/') ||
                    (currentUrl.includes('player.php') && !currentUrl.includes('/mod/quiz/')) ||
                    document.querySelector('iframe[src*="scorm"], iframe[src*="genially"], #scorm_object, #scormpage, #scorm_content') !== null ||
                    hasScormApi
                );

                const isBanWebSurvey = window.location.hostname.includes('tierra.unipiloto.edu.co') && (
                    currentUrl.includes('bvsktess') ||
                    currentUrl.includes('DisplaySrvy') ||
                    document.querySelector('input[type="radio"]') !== null
                );

                const hasSurveys = !isMoodleQuiz && (
                    currentUrl.includes('/mod/feedback/') ||
                    currentUrl.includes('/mod/questionnaire/') ||
                    document.querySelector('.feedback-item-multichoice') !== null ||
                    isBanWebSurvey
                );

                const isLessonPage = currentUrl.includes('/mod/lesson/view.php') &&
                    document.querySelector('form[action*="mod/lesson/continue.php"] button, form[action*="mod/lesson/continue.php"] input[type="submit"]') !== null;

                const timerRegex = /(?:dedicar al menos|established in|at least|minimum of|establecido en|menos|mínimo de)\s+(\d+)\s+(?:minutes|minutos)/i;
                const hasExplicitTimeRequirement = timerRegex.test(fullBodyText);

                const needsTimer = !isMoodleQuiz && !isActivityCompleted && hasExplicitTimeRequirement;

                const isGradeReport = (currentUrl.includes('/grade/report/user/') || currentUrl.includes('/grade/report/')) &&
                    document.querySelector('table.user-grade') !== null;

                return {
                    needsTimer,
                    hasScorm,
                    hasSurveys,
                    isLessonPage,
                    isQuizReview,
                    isQuizAttempt,
                    isQuizView,
                    isMoodleQuiz,
                    isGradeReport
                };
            }
        };

        const UiModule = {
            panelId: 'moodle-toolkit-panel',

            Icons: {
                settings: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
                zap: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
                loader: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
                stop: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/></svg>',
                clock: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
                rocket: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>',
                x: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
                minimize: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>',
                brain: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 4.44-2.04z"/><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-4.44-2.04z"/></svg>',
                refresh: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>',
                trash: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
                clipboard: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
                checkCircle: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
                xCircle: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
                fileText: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
                download: '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
                check: '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
            },

            injectStyles() {
                if (document.getElementById('moodle-toolkit-styles')) return;
                const style = document.createElement('style');
                style.id = 'moodle-toolkit-styles';
                style.textContent = `
                    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap');
                    #moodle-toolkit-panel {
                        position: fixed; top: 16px; right: 16px; z-index: 999999;
                        width: 264px; background: #ffffff; color: #0f172a;
                        border: 1px solid #e2e8f0; border-radius: 12px;
                        padding: 16px; font-family: 'Inter', ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
                        font-size: 13px; line-height: 1.5;
                        box-shadow: 0 10px 15px -3px rgba(0,0,0,0.10), 0 4px 6px -4px rgba(0,0,0,0.10);
                    }
                    #moodle-toolkit-panel .tk-header {
                        display: flex; align-items: center; justify-content: space-between;
                        margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid #e2e8f0;
                    }
                    #moodle-toolkit-panel .tk-title {
                        font-weight: 600; font-size: 14px; color: #0f172a;
                        display: flex; align-items: center; gap: 6px;
                    }
                    #moodle-toolkit-panel .tk-close {
                        background: transparent; border: none; color: #64748b; cursor: pointer;
                        font-size: 16px; line-height: 1; padding: 2px 6px; border-radius: 6px;
                        transition: background .15s ease, color .15s ease;
                    }
                    #moodle-toolkit-panel .tk-close:hover { background: #f1f5f9; color: #0f172a; }
                    #moodle-toolkit-panel .tk-body { display: flex; flex-direction: column; gap: 8px; }
                    #moodle-toolkit-panel .tk-btn {
                        width: 100%; height: 36px; border: 1px solid transparent; border-radius: 8px;
                        font-size: 13px; font-weight: 500; cursor: pointer;
                        transition: all .15s ease; display: inline-flex; align-items: center;
                        justify-content: center; gap: 6px; font-family: inherit;
                    }
                    #moodle-toolkit-panel .tk-btn:disabled { opacity: .55; cursor: not-allowed; }
                    #moodle-toolkit-panel .tk-btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(15,23,42,.2); }
                    #moodle-toolkit-panel .tk-btn-primary { background: #0f172a; color: #ffffff; }
                    #moodle-toolkit-panel .tk-btn-primary:hover:not(:disabled) { background: #1e293b; }
                    #moodle-toolkit-panel .tk-btn-secondary { background: #f1f5f9; color: #0f172a; }
                    #moodle-toolkit-panel .tk-btn-secondary:hover:not(:disabled) { background: #e2e8f0; }
                    #moodle-toolkit-panel .tk-btn-destructive { background: #dc2626; color: #ffffff; }
                    #moodle-toolkit-panel .tk-btn-destructive:hover:not(:disabled) { background: #b91c1c; }
                    #moodle-toolkit-panel .tk-btn-outline { background: #ffffff; color: #0f172a; border-color: #e2e8f0; }
                    #moodle-toolkit-panel .tk-btn-outline:hover:not(:disabled) { background: #f8fafc; }
                    #moodle-toolkit-panel .tk-section { border-top: 1px solid #e2e8f0; padding-top: 10px; margin-top: 2px; }
                    #moodle-toolkit-panel .tk-label {
                        display: block; font-size: 11px; font-weight: 500; color: #64748b;
                        margin-bottom: 6px; text-transform: uppercase; letter-spacing: .05em;
                    }
                    #moodle-toolkit-panel .tk-row { display: flex; gap: 6px; align-items: stretch; }
                    #moodle-toolkit-panel .tk-select {
                        flex: 1; height: 36px; border: 1px solid #e2e8f0; border-radius: 8px;
                        padding: 0 10px; font-size: 13px; background: #ffffff; color: #0f172a;
                        outline: none; transition: border-color .15s ease, box-shadow .15s ease; font-family: inherit;
                    }
                    #moodle-toolkit-panel .tk-select:focus { border-color: #0f172a; box-shadow: 0 0 0 3px rgba(15,23,42,.15); }
                    #moodle-toolkit-panel .tk-timer {
                        display: none; background: #f0fdf4; color: #166534; text-align: center;
                        padding: 8px; border-radius: 8px; font-weight: 600; font-size: 13px;
                        border: 1px solid #bbf7d0;
                    }
                    #moodle-toolkit-panel .tk-timer span { font-variant-numeric: tabular-nums; }
                    #moodle-toolkit-panel .tk-header-actions { display: flex; gap: 4px; }
                    #moodle-toolkit-panel .tk-switch {
                        position: relative; display: inline-block; width: 34px; height: 20px; flex-shrink: 0;
                    }
                    #moodle-toolkit-panel .tk-switch input { opacity: 0; width: 0; height: 0; }
                    #moodle-toolkit-panel .tk-slider {
                        position: absolute; cursor: pointer; inset: 0; background: #cbd5e1;
                        border-radius: 999px; transition: background .2s ease;
                    }
                    #moodle-toolkit-panel .tk-slider::before {
                        content: ""; position: absolute; height: 14px; width: 14px; left: 3px; bottom: 3px;
                        background: #ffffff; border-radius: 50%; transition: transform .2s ease;
                        box-shadow: 0 1px 2px rgba(0,0,0,0.2);
                    }
                    #moodle-toolkit-panel .tk-switch input:checked + .tk-slider { background: #16a34a; }
                    #moodle-toolkit-panel .tk-switch input:checked + .tk-slider::before { transform: translateX(14px); }
                    #moodle-toolkit-panel.tk-minimized .tk-body { display: none; }
                    #moodle-toolkit-panel.tk-minimized { cursor: pointer; }
                    #moodle-toolkit-panel.tk-minimized:hover { border-color: #64748b; }
                    #moodle-toolkit-panel .tk-card {
                        background: #f8fafc; border: 1px solid #e2e8f0;
                        border-radius: 8px; padding: 10px 12px; margin-bottom: 8px;
                    }
                    #moodle-toolkit-panel .tk-stat-header {
                        display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;
                    }
                    #moodle-toolkit-panel .tk-stat-title {
                        font-weight: 600; color: #0f172a; font-size: 13px;
                        display: flex; align-items: center; gap: 6px;
                    }
                    #moodle-toolkit-panel .tk-stat-title svg { color: #64748b; flex-shrink: 0; }
                    #moodle-toolkit-panel .tk-stat-desc {
                        color: #64748b; font-size: 11px; line-height: 1.35;
                    }
                    #moodle-toolkit-panel .tk-pill {
                        background: #e0f2fe; color: #0369a1; font-size: 11px;
                        padding: 2px 8px; border-radius: 9999px; font-weight: 600;
                    }
                    #moodle-toolkit-panel .tk-stat-list {
                        display: flex; flex-direction: column; gap: 6px; padding: 2px 0; margin-bottom: 6px;
                    }
                    #moodle-toolkit-panel .tk-stat-item {
                        display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500;
                    }
                    #moodle-toolkit-panel .tk-stat-item svg { flex-shrink: 0; }
                    #moodle-toolkit-panel .tk-stat-correct { color: #15803d; }
                    #moodle-toolkit-panel .tk-stat-correct svg { color: #16a34a; }
                    #moodle-toolkit-panel .tk-stat-incorrect { color: #b91c1c; }
                    #moodle-toolkit-panel .tk-stat-incorrect svg { color: #dc2626; }
                    .tk-badge-correct { background: #dcfce7 !important; color: #15803d !important; border: 1px solid #bbf7d0; }
                    .tk-badge-wrong { background: #fee2e2 !important; color: #b91c1c !important; border: 1px solid #fecaca; }
                    @media (prefers-color-scheme: dark) {
                        #moodle-toolkit-panel { background: #0f172a; color: #f8fafc; border-color: #334155; box-shadow: 0 10px 15px -3px rgba(0,0,0,.4); }
                        #moodle-toolkit-panel .tk-header { border-bottom-color: #334155; }
                        #moodle-toolkit-panel .tk-title { color: #f8fafc; }
                        #moodle-toolkit-panel .tk-close { color: #94a3b8; }
                        #moodle-toolkit-panel .tk-close:hover { background: #1e293b; color: #f8fafc; }
                        #moodle-toolkit-panel .tk-btn-primary { background: #f8fafc; color: #0f172a; }
                        #moodle-toolkit-panel .tk-btn-primary:hover:not(:disabled) { background: #e2e8f0; }
                        #moodle-toolkit-panel .tk-btn-secondary { background: #1e293b; color: #f8fafc; }
                        #moodle-toolkit-panel .tk-btn-secondary:hover:not(:disabled) { background: #334155; }
                        #moodle-toolkit-panel .tk-btn-outline { background: #0f172a; color: #f8fafc; border-color: #334155; }
                        #moodle-toolkit-panel .tk-btn-outline:hover:not(:disabled) { background: #1e293b; border-color: #475569; }
                        #moodle-toolkit-panel .tk-select { background: #0f172a; color: #f8fafc; border-color: #334155; }
                        #moodle-toolkit-panel .tk-timer { background: #052e16; color: #86efac; border-color: #166534; }
                        #moodle-toolkit-panel .tk-section { border-top-color: #334155; }
                        #moodle-toolkit-panel .tk-label { color: #94a3b8; }
                        #moodle-toolkit-panel .tk-card { background: #1e293b !important; border-color: #334155 !important; }
                        #moodle-toolkit-panel .tk-stat-title { color: #f8fafc !important; }
                        #moodle-toolkit-panel .tk-stat-title svg { color: #94a3b8 !important; }
                        #moodle-toolkit-panel .tk-stat-desc { color: #cbd5e1 !important; }
                        #moodle-toolkit-panel .tk-pill { background: #0c4a6e !important; color: #38bdf8 !important; }
                        #moodle-toolkit-panel .tk-stat-correct { color: #86efac !important; }
                        #moodle-toolkit-panel .tk-stat-correct svg { color: #4ade80 !important; }
                        #moodle-toolkit-panel .tk-stat-incorrect { color: #fca5a5 !important; }
                        #moodle-toolkit-panel .tk-stat-incorrect svg { color: #f87171 !important; }
                        .tk-badge-correct { background: #064e3b !important; color: #86efac !important; border-color: #059669 !important; }
                        .tk-badge-wrong { background: #7f1d1d !important; color: #fca5a5 !important; border-color: #dc2626 !important; }
                        #tk-quiz-review-stats, #tk-quiz-attempt-stats, #tk-quiz-view-stats { color: #cbd5e1 !important; }
                    }
                `;
                document.head.appendChild(style);
            },

            render(flags) {
                if (document.getElementById(this.panelId)) return;
                const isMoodleOrBanWeb = window.location.hostname.includes('unipiloto.edu.co');
                if (!isMoodleOrBanWeb || isStandaloneMediaOrDocument()) return;

                if (!flags.isLessonPage && !flags.needsTimer && !flags.hasScorm && !flags.hasSurveys && !flags.isQuizReview && !flags.isQuizAttempt && !flags.isQuizView && !flags.isGradeReport) return;

                this.injectStyles();

                const isAutoRunning = localStorage.getItem(StorageKeys.ACTIVE) === 'true';

                const panel = document.createElement('div');
                panel.id = this.panelId;

                let html = `
                    <div class="tk-header">
                        <span class="tk-title">${this.Icons.settings} Moodle Toolkit</span>
                        <div class="tk-header-actions">
                            <button class="tk-close" id="minimize-toolkit-panel" aria-label="Minimizar">${this.Icons.minimize || '–'}</button>
                            <button class="tk-close" id="close-toolkit-panel" aria-label="Cerrar">${this.Icons.x}</button>
                        </div>
                    </div>
                    <div class="tk-body">`;

                const isQuizPage = flags.isQuizReview || flags.isQuizAttempt || (document.querySelectorAll('.que').length > 0);
                if (isQuizPage) {
                    html += `
                        <div class="tk-section" style="border-top:none; padding-top:0;">
                            <button id="btn-tk-quiz-copy-all" class="tk-btn tk-btn-outline" style="font-size:12px; height:32px; width:100%; display:flex; align-items:center; justify-content:center; gap:6px; font-weight:600;">
                                ${this.Icons.clipboard} Copiar preguntas del examen
                            </button>
                        </div>`;
                }

                if (flags.isQuizReview) {
                    html += `
                        <div class="tk-section">
                            <label class="tk-label">${this.Icons.brain} Asistente de Quiz (Revisión)</label>
                            <div id="tk-quiz-review-stats" style="font-size:12px; color:#475569; margin-bottom:8px; line-height:1.4;">
                                Analizando respuestas de la revisión...
                            </div>
                            <div class="tk-row" style="margin-bottom:6px;">
                                <button id="btn-tk-quiz-rescan" class="tk-btn tk-btn-primary" style="flex:1;">
                                    ${this.Icons.refresh} Re-escanear
                                </button>
                            </div>
                            <button id="btn-tk-quiz-clear" class="tk-btn tk-btn-outline" style="font-size:11px; height:28px;">
                                ${this.Icons.trash} Limpiar memoria
                            </button>
                        </div>`;
                }

                if (flags.isQuizAttempt) {
                    const stats = QuizModule.getQuizStats();
                    const hasData = stats.questionCount > 0;

                    html += `
                        <div class="tk-section">
                            <label class="tk-label">${this.Icons.brain} Asistente de Quiz (Intento)</label>`;

                    if (!hasData) {
                        html += `
                            <div class="tk-stat-desc" style="margin-bottom:4px;">
                                Sin respuestas previas guardadas para este examen.
                            </div>
                        </div>`;
                    } else {
                        html += `
                            <div id="tk-quiz-attempt-stats" style="font-size:12px; color:#475569; margin-bottom:8px; line-height:1.4;">
                                Cargando respuestas memorizadas...
                            </div>
                            <div class="tk-row" style="margin-bottom:6px;">
                                <button id="btn-tk-quiz-apply" class="tk-btn tk-btn-primary" style="flex:1;">
                                    ${this.Icons.zap} Re-aplicar Respuestas
                                </button>
                            </div>
                            <button id="btn-tk-quiz-clear" class="tk-btn tk-btn-outline" style="font-size:11px; height:28px;">
                                ${this.Icons.trash} Limpiar memoria
                            </button>
                        </div>`;
                    }
                }

                if (flags.isQuizView && !flags.isQuizReview && !flags.isQuizAttempt) {
                    const stats = QuizModule.getQuizStats();
                    const hasData = stats.questionCount > 0;
                    if (hasData) {
                        html += `
                            <div class="tk-section" style="border-top:none; padding-top:0;">
                                <label class="tk-label">${this.Icons.brain} Asistente de Quiz</label>
                                <div id="tk-quiz-view-stats" style="font-size:12px; color:#475569; margin-bottom:8px; line-height:1.4;">
                                    Memoria activa para este examen.
                                </div>
                                <button id="btn-tk-quiz-clear" class="tk-btn tk-btn-outline" style="font-size:11px; height:28px;">
                                    ${this.Icons.trash} Limpiar memoria
                                </button>
                            </div>`;
                    }
                }

                if (flags.isLessonPage) {
                    html += `
                        <button id="btn-tk-autosafe" class="tk-btn ${isAutoRunning ? 'tk-btn-secondary' : 'tk-btn-primary'}" ${isAutoRunning ? 'disabled' : ''}>
                            ${isAutoRunning ? `${this.Icons.loader} Avanzando Solo...` : `${this.Icons.zap} Auto-Avanzar (Lección)`}
                        </button>
                        <button id="btn-tk-stop" class="tk-btn tk-btn-destructive">${this.Icons.stop} Detener Avance</button>`;
                }

                if (flags.needsTimer) {
                    html += `
                        <button id="btn-tk-timer" class="tk-btn tk-btn-primary">${this.Icons.clock} Iniciar Temporizador</button>
                        <div id="toolkit-timer-display" class="tk-timer">${this.Icons.clock} Restante: <span id="toolkit-timer-text">00:00</span></div>`;
                }

                if (flags.hasScorm) {
                    html += `
                        <button id="btn-tk-scorm" class="tk-btn tk-btn-primary">${this.Icons.rocket} Completar SCORM</button>`;
                }

                if (flags.hasSurveys) {
                    html += `
                        <div class="tk-section">
                            <label class="tk-label" for="select-nota-toolkit">Calificar encuesta</label>
                            <div class="tk-row">
                                <select id="select-nota-toolkit" class="tk-select">
                                    <option value="5" selected>5 (Excelente)</option>
                                    <option value="4">4</option>
                                    <option value="3">3</option>
                                    <option value="2">2</option>
                                    <option value="1">1</option>
                                </select>
                                <button id="btn-tk-grade" class="tk-btn tk-btn-primary" style="width:auto;padding:0 14px;">Aplicar</button>
                            </div>
                        </div>`;
                }

                if (flags.isGradeReport) {
                    const isSimEnabled = GradeSimulatorModule.isEnabled();
                    html += `
                        <div class="tk-section" style="border-top:none; padding-top:0;">
                            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
                                <label class="tk-label" style="margin-bottom:0; display:flex; align-items:center; gap:5px;">
                                    ${this.Icons.checkCircle} Simulador de Notas
                                </label>
                                <label class="tk-switch" title="Habilitar o deshabilitar simulador">
                                    <input type="checkbox" id="tk-sim-toggle" ${isSimEnabled ? 'checked' : ''} />
                                    <span class="tk-slider"></span>
                                </label>
                            </div>
                            <div id="tk-grade-sim-off-msg" style="display:${isSimEnabled ? 'none' : 'block'}; font-size:11px; color:#64748b; line-height:1.4;">
                                Activa el switch para editar notas en la tabla y simular tu definitiva.
                            </div>
                            <div id="tk-grade-sim-controls" style="display:${isSimEnabled ? 'block' : 'none'};">
                                <div id="tk-grade-sim-summary" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; margin-bottom:8px;">
                                    Cargando calificaciones...
                                </div>
                                <div class="tk-row" style="align-items:center; margin-bottom:6px;">
                                    <span style="font-size:11px; color:#64748b; white-space:nowrap;">Meta definitiva:</span>
                                    <input id="tk-sim-target" type="number" step="0.5" value="30" class="tk-select" style="height:30px; font-size:12px; text-align:center;" />
                                </div>
                                <div class="tk-row" style="margin-bottom:6px;">
                                    <input id="tk-sim-fill-val" type="number" step="0.5" value="40" class="tk-select" style="height:32px; font-size:12px; text-align:center;" />
                                    <button id="btn-tk-sim-fill" class="tk-btn tk-btn-primary" style="width:auto; height:32px; padding:0 10px; font-size:12px;">Llenar vacías</button>
                                </div>
                                <button id="btn-tk-sim-reset" class="tk-btn tk-btn-outline" style="font-size:11px; height:28px;">
                                    ${this.Icons.refresh} Restaurar notas reales
                                </button>
                            </div>
                        </div>`;
                }

                html += `</div>`;
                panel.innerHTML = html;
                if (localStorage.getItem('moodle_toolkit_minimized') === 'true' && !flags.isQuizAttempt && !flags.isQuizReview) {
                    panel.classList.add('tk-minimized');
                }
                try {
                    const savedPos = JSON.parse(localStorage.getItem('moodle_toolkit_pos') || 'null');
                    if (savedPos && savedPos.left && savedPos.top) {
                        panel.style.left = savedPos.left;
                        panel.style.top = savedPos.top;
                        panel.style.right = 'auto';
                    }
                } catch (e) { /* noop */ }
                document.body.appendChild(panel);

                this.bindEvents();
            },

            bindEvents() {
                const autoSafeBtn = document.getElementById('btn-tk-autosafe');
                if (autoSafeBtn) {
                    autoSafeBtn.onclick = () => {
                        AutoAdvanceModule.start();
                        autoSafeBtn.classList.remove('tk-btn-primary');
                        autoSafeBtn.classList.add('tk-btn-secondary');
                        autoSafeBtn.innerHTML = `${UiModule.Icons.loader} Avanzando Solo...`;
                        autoSafeBtn.disabled = true;
                    };
                }

                const stopBtn = document.getElementById('btn-tk-stop');
                if (stopBtn) stopBtn.onclick = () => AutoAdvanceModule.stop(true);

                const timerBtn = document.getElementById('btn-tk-timer');
                if (timerBtn) timerBtn.onclick = () => TimerModule.start();

                const scormBtn = document.getElementById('btn-tk-scorm');
                if (scormBtn) scormBtn.onclick = () => ScormModule.complete();

                const gradeBtn = document.getElementById('btn-tk-grade');
                if (gradeBtn) gradeBtn.onclick = () => GraderModule.execute();

                const simToggle = document.getElementById('tk-sim-toggle');
                if (simToggle) {
                    simToggle.addEventListener('change', () => {
                        GradeSimulatorModule.setEnabled(simToggle.checked);
                    });
                }

                const simTargetInput = document.getElementById('tk-sim-target');
                if (simTargetInput) {
                    simTargetInput.addEventListener('input', () => {
                        simTargetInput.dataset.tkEdited = 'true';
                        GradeSimulatorModule.recalculate();
                    });
                }

                const simFillInput = document.getElementById('tk-sim-fill-val');
                if (simFillInput) {
                    simFillInput.addEventListener('input', () => {
                        simFillInput.dataset.tkEdited = 'true';
                    });
                }

                const simFillBtn = document.getElementById('btn-tk-sim-fill');
                if (simFillBtn) {
                    simFillBtn.onclick = () => {
                        const val = document.getElementById('tk-sim-fill-val')?.value;
                        GradeSimulatorModule.fillEmpty(val);
                    };
                }

                const simResetBtn = document.getElementById('btn-tk-sim-reset');
                if (simResetBtn) {
                    simResetBtn.onclick = () => GradeSimulatorModule.reset();
                }

                const rescanBtn = document.getElementById('btn-tk-quiz-rescan');
                if (rescanBtn) {
                    rescanBtn.onclick = () => {
                        const res = QuizModule.scanReviewPage(true);
                        alert(`🧠 Revisión analizada:\n- ${res.correctCount} respuestas correctas guardadas\n- ${res.incorrectCount} opciones incorrectas registradas`);
                    };
                }

                const applyBtn = document.getElementById('btn-tk-quiz-apply');
                if (applyBtn) {
                    applyBtn.onclick = () => {
                        const res = QuizModule.applyAttemptAnswers();
                        alert(`⚡ Respuestas aplicadas:\n- ${res.filledCount} correctas prellenadas\n- ${res.struckCount} incorrectas tachadas`);
                    };
                }

                const clearQuizBtn = document.getElementById('btn-tk-quiz-clear');
                if (clearQuizBtn) {
                    clearQuizBtn.onclick = () => {
                        if (confirm('¿Deseas borrar la memoria de respuestas para este examen?')) {
                            QuizModule.clearQuizData();
                        }
                    };
                }

                const copyAllBtn = document.getElementById('btn-tk-quiz-copy-all');
                if (copyAllBtn) {
                    copyAllBtn.onclick = () => QuizModule.copyAllQuizContent();
                }

                const closeBtn = document.getElementById('close-toolkit-panel');
                if (closeBtn) closeBtn.onclick = () => document.getElementById(this.panelId)?.remove();

                const panel = document.getElementById(this.panelId);
                const header = panel?.querySelector('.tk-header');
                if (panel && header) {
                    let dragging = false;
                    let offsetX = 0;
                    let offsetY = 0;
                    header.addEventListener('mousedown', (e) => {
                        if (e.target.closest('button')) return;
                        dragging = true;
                        const rect = panel.getBoundingClientRect();
                        offsetX = e.clientX - rect.left;
                        offsetY = e.clientY - rect.top;
                        panel.style.right = 'auto';
                        e.preventDefault();
                    });
                    document.addEventListener('mousemove', (e) => {
                        if (!dragging) return;
                        panel.style.left = `${e.clientX - offsetX}px`;
                        panel.style.top = `${e.clientY - offsetY}px`;
                    });
                    document.addEventListener('mouseup', () => {
                        if (!dragging) return;
                        dragging = false;
                        localStorage.setItem('moodle_toolkit_pos', JSON.stringify({ left: panel.style.left, top: panel.style.top }));
                    });
                }

                const minimizeBtn = document.getElementById('minimize-toolkit-panel');
                if (minimizeBtn) {
                    minimizeBtn.onclick = () => {
                        const panel = document.getElementById(this.panelId);
                        if (!panel) return;
                        const minimized = panel.classList.toggle('tk-minimized');
                        localStorage.setItem('moodle_toolkit_minimized', minimized ? 'true' : 'false');
                    };
                }

                if (header) {
                    header.addEventListener('click', (e) => {
                        if (e.target.closest('#close-toolkit-panel') || e.target.closest('#minimize-toolkit-panel')) return;
                        if (panel?.classList.contains('tk-minimized')) {
                            panel.classList.remove('tk-minimized');
                            localStorage.setItem('moodle_toolkit_minimized', 'false');
                        }
                    });
                }
            }
        };

        function init() {
            window.addEventListener('beforeunload', (event) => {
                if (State.timerActive) {
                    event.preventDefault();
                    event.returnValue = '';
                }
            });

            window.addEventListener('load', () => {
                if (localStorage.getItem(StorageKeys.ACTIVE) === 'true') {
                    AutoAdvanceModule.triggerNext();
                }
            });

            const run = () => {
                const flags = PageDetector.detect();
                UiModule.render(flags);

                if (flags.isQuizReview) {
                    QuizModule.scanReviewPage();
                } else if (flags.isQuizAttempt) {
                    setTimeout(() => {
                        QuizModule.applyAttemptAnswers();
                    }, 400);
                } else if (flags.isQuizView) {
                    const stats = QuizModule.getQuizStats();
                    const statEl = document.getElementById('tk-quiz-view-stats');
                    if (statEl) {
                        const icons = UiModule.Icons;
                        statEl.innerHTML = `
                            <div class="tk-stat-list" style="margin-bottom:6px;">
                                <div class="tk-stat-item">
                                    ${icons.fileText} <span><b>${stats.questionCount}</b> preguntas en memoria</span>
                                </div>
                                <div class="tk-stat-item tk-stat-correct">
                                    ${icons.checkCircle} <span><b>${stats.correctCount}</b> correctas</span>
                                </div>
                                <div class="tk-stat-item tk-stat-incorrect">
                                    ${icons.xCircle} <span><b>${stats.incorrectCount}</b> a tachar</span>
                                </div>
                            </div>
                            <div class="tk-stat-desc">Se aplicarán automáticamente al iniciar intento.</div>
                        `;
                    }
                }

                if (flags.isGradeReport && GradeSimulatorModule.isEnabled()) {
                    GradeSimulatorModule.init();
                }

                QuizModule.injectQuestionCopyButtons();
                AudioModule.observe();
                MatchingHelperModule.observe();
            };

            if (document.readyState === 'complete' || document.readyState === 'interactive') {
                run();
            } else {
                window.addEventListener('load', run);
            }
        }

        return { init, State, AutoAdvanceModule, QuizModule, AudioModule, MatchingHelperModule, GradeSimulatorModule };
    })();

    MoodleToolkit.init();
})();
