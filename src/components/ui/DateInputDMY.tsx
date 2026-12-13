import React, { useEffect, useRef, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import { useDateFormat } from '../../context/DateFormatContext';
import { formatISOToDMY, parseToDateParts } from '../../utils/formatters';

interface DateInputDMYProps {
  value: string;
  onChange: (isoValue: string) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  title?: string;
  ariaLabel?: string;
  allowClear?: boolean;
}

function toCanonicalISO(parts: { year: number; month: number; day: number } | null): string {
  if (!parts) return '';
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export const DateInputDMY: React.FC<DateInputDMYProps> = ({
  value,
  onChange,
  required = false,
  disabled = false,
  className = '',
  placeholder,
  title,
  ariaLabel,
  allowClear = false,
}) => {
  const { dateFormat, dateFormatMeta } = useDateFormat();
  const textInputRef = useRef<HTMLInputElement>(null);
  const nativePickerRef = useRef<HTMLInputElement>(null);
  const [displayText, setDisplayText] = useState<string>(() => formatISOToDMY(value, dateFormat));

  const canonicalISO = toCanonicalISO(parseToDateParts(value));
  const resolvedPlaceholder = placeholder || dateFormatMeta.placeholder;
  const resolvedTitle = title || `Format: ${dateFormat} (e.g., ${dateFormatMeta.example})`;
  const resolvedAriaLabel = ariaLabel || title || `Date (${dateFormat})`;

  useEffect(() => {
    setDisplayText(formatISOToDMY(value, dateFormat));
  }, [value, dateFormat]);

  useEffect(() => {
    const el = textInputRef.current;
    if (!el) return;
    const trimmed = displayText.trim();
    if (!trimmed) {
      el.setCustomValidity('');
      return;
    }
    const parsedIso = toCanonicalISO(
      parseToDateParts(trimmed, { preferMonthFirst: dateFormat === 'MM-DD-YYYY' })
    );
    el.setCustomValidity(
      parsedIso
        ? ''
        : `Enter a valid date in ${dateFormat} format (e.g., ${dateFormatMeta.example}).`
    );
  }, [displayText, dateFormat, dateFormatMeta.example]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const trimmed = raw.trim();
    if (!trimmed) {
      setDisplayText('');
      onChange('');
      return;
    }

    // If user pasted canonical ISO YYYY-MM-DD (or YYYY/MM/DD), convert directly to active display format
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(trimmed)) {
      const iso = toCanonicalISO(parseToDateParts(trimmed));
      if (iso) {
        setDisplayText(formatISOToDMY(iso, dateFormat));
        onChange(iso);
        return;
      }
    }

    // Auto-insert separator only for pure digit typing up to 8 digits
    if (/^\d+$/.test(trimmed) && trimmed.length <= 8 && dateFormat !== 'YYYY-MM-DD') {
      const sep = dateFormatMeta.separator;
      let masked = trimmed;
      if (trimmed.length > 4) {
        masked = `${trimmed.slice(0, 2)}${sep}${trimmed.slice(2, 4)}${sep}${trimmed.slice(4)}`;
      } else if (trimmed.length > 2) {
        masked = `${trimmed.slice(0, 2)}${sep}${trimmed.slice(2)}`;
      }
      setDisplayText(masked);
      if (trimmed.length === 8) {
        const iso = toCanonicalISO(
          parseToDateParts(masked, { preferMonthFirst: dateFormat === 'MM-DD-YYYY' })
        );
        if (iso) onChange(iso);
      }
      return;
    }

    setDisplayText(raw);

    // Sync complete dates (e.g., 06-Dec-2026 or 06-12-2026) immediately without interrupting typing
    if (
      /^\d{1,2}[-/.\s][A-Za-z]{3,9}[-/.\s]\d{4}$/.test(trimmed) ||
      /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(trimmed) ||
      /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed)
    ) {
      const iso = toCanonicalISO(
        parseToDateParts(trimmed, { preferMonthFirst: dateFormat === 'MM-DD-YYYY' })
      );
      if (iso) {
        onChange(iso);
      }
    }
  };

  const handleBlur = () => {
    const trimmed = displayText.trim();
    if (!trimmed) {
      if (canonicalISO) onChange('');
      return;
    }
    const parsedParts = parseToDateParts(trimmed, {
      preferMonthFirst: dateFormat === 'MM-DD-YYYY',
    });
    if (parsedParts) {
      const iso = toCanonicalISO(parsedParts);
      setDisplayText(formatISOToDMY(iso, dateFormat));
      if (iso !== canonicalISO) {
        onChange(iso);
      }
    }
  };

  const openCalendarPicker = () => {
    if (disabled) return;
    const picker = nativePickerRef.current;
    if (!picker) return;
    try {
      const withShowPicker = picker as HTMLInputElement & { showPicker?: () => void };
      if (typeof withShowPicker.showPicker === 'function') {
        withShowPicker.showPicker();
      } else {
        picker.focus();
        picker.click();
      }
    } catch {
      picker.focus();
      picker.click();
    }
  };

  const showClearBtn = allowClear && !required && !disabled && Boolean(displayText);
  const rightPaddingClass = showClearBtn ? 'pr-12' : 'pr-8';

  return (
    <div className="relative w-full">
      <input
        ref={textInputRef}
        type="text"
        inputMode="text"
        maxLength={20}
        required={required}
        disabled={disabled}
        value={displayText}
        onChange={handleTextChange}
        onBlur={handleBlur}
        placeholder={resolvedPlaceholder}
        title={resolvedTitle}
        aria-label={resolvedAriaLabel}
        className={`${className} font-mono tabular-nums ${rightPaddingClass}`.trim()}
      />

      {showClearBtn && (
        <button
          type="button"
          onClick={() => {
            setDisplayText('');
            onChange('');
          }}
          className="absolute right-7 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
          title="Clear date"
          aria-label="Clear date"
        >
          <X className="w-3 h-3" />
        </button>
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={openCalendarPicker}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-teal-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        title={`Pick date from calendar (${dateFormat})`}
        aria-label="Open calendar picker"
      >
        <Calendar className="w-3.5 h-3.5" />
      </button>

      <input
        ref={nativePickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        value={canonicalISO}
        onChange={(e) => {
          const picked = e.target.value;
          setDisplayText(formatISOToDMY(picked, dateFormat));
          onChange(picked);
        }}
        className="sr-only pointer-events-none"
      />
    </div>
  );
};
