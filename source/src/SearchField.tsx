import { useRef } from 'react';
import { X } from 'lucide-react';
import { tr } from './i18n';

export function SearchField({ label, placeholder, value, onChange, inputClassName }: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (value: string) => void;
    inputClassName?: string;
}) {
    const input = useRef<HTMLInputElement>(null);
    const clearLabel = tr('Очистить поиск');

    return <div className="search-field">
        <input
            ref={input}
            type="text"
            className={inputClassName}
            aria-label={label}
            placeholder={placeholder}
            value={value}
            onChange={event => onChange(event.target.value)}
        />
        {value.length > 0 && <button
            className="search-field-clear"
            type="button"
            aria-label={clearLabel}
            title={clearLabel}
            onClick={() => {
                onChange('');
                input.current?.focus({ preventScroll: true });
            }}
        ><X size={15} aria-hidden="true"/></button>}
    </div>;
}
