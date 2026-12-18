import React, { useEffect, useState } from 'react';
import type { TickerNotice } from '../lib/notificationFeed';

/**
 * شريط الإشعارات: سطر واحد رفيع تحت الهيدر، النص بيمشي من الشمال لليمين زي
 * شريط الأخبار، والإشعارات بتعدي واحدة ورا التانية. مش نافذة منبثقة، مش مودال،
 * ومش بيغطي حاجة: الضغط عليه بيفتح الإشعار اللي بيعرضه.
 */
interface NotificationTickerProps {
  notices: TickerNotice[];
  onOpen: (notice: TickerNotice) => void;
  rotateMs?: number;
}

export const NotificationTicker: React.FC<NotificationTickerProps> = ({ notices, onOpen, rotateMs = 8000 }) => {
  const [index, setIndex] = useState(0);
  const count = notices.length;

  useEffect(() => {
    if (count < 2) return undefined;
    const timer = window.setInterval(() => setIndex((current) => (current + 1) % count), rotateMs);
    return () => window.clearInterval(timer);
  }, [count, rotateMs]);

  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  if (count === 0) return null;
  const current = notices[Math.min(index, count - 1)];

  return (
    <div className="notification-ticker shrink-0" role="status" aria-live="polite" aria-label="شريط الإشعارات">
      <button
        type="button"
        onClick={() => onOpen(current)}
        className="notification-ticker__track"
        title={current.text}
        aria-label={current.text}
      >
        <span className="notification-ticker__dot" aria-hidden="true" />
        <span key={current.id} className="notification-ticker__text">
          {current.text}
        </span>
        {count > 1 && (
          <span className="notification-ticker__count" aria-hidden="true">
            {index + 1}/{count}
          </span>
        )}
      </button>
    </div>
  );
};
