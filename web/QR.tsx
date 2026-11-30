import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

export function QR({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(value, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#2b2623', light: '#ffffff' } }).then(setSvg).catch(() => setSvg(''));
  }, [value]);
  return <div role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} style={{ lineHeight: 0 }} />;
}
