import {useEffect} from 'react';
import {tr} from './i18n';

export const EPIC_LOGIN_EVENT = 'um-epic-login';
export const EPIC_THROTTLE_MESSAGE = 'Epic временно ограничила частоту запросов. Повторите попытку позже.';

export function epicThrottleSeconds(error: unknown): number {
    const message = error instanceof Error ? error.message : error;
    if (typeof message !== 'string') return 0;
    const match = /^UM_EPIC_THROTTLED:([1-9][0-9]{0,3})$/.exec(message);
    if (!match || match[0] !== message) return 0;
    const seconds = Number(match[1]);
    return seconds <= 3600 ? seconds : 0;
}

export function isEpicAuthRequired(error: unknown): boolean {
    return (error instanceof Error ? error.message : error) === 'UM_EPIC_AUTH_REQUIRED';
}
export function useEpicAuthLogin(openLogin: () => void) {
    useEffect(() => {
        const login = () => openLogin();
        window.addEventListener(EPIC_LOGIN_EVENT, login);
        return () => window.removeEventListener(EPIC_LOGIN_EVENT, login);
    }, [openLogin]);
}
export function EpicAuthError({error}: {error: string}) {
    if (!error) return null;
    const authRequired = isEpicAuthRequired(error);
    const message = authRequired ? 'Не удалось восстановить вход Epic. Проверьте сеть или войдите заново'
        : epicThrottleSeconds(error) ? EPIC_THROTTLE_MESSAGE : error;
    return <p className="error-text" role="alert">{tr(message)}{authRequired && <button onClick={() => window.dispatchEvent(new Event(EPIC_LOGIN_EVENT))}>{tr('Войти в Epic')}</button>}</p>;
}
