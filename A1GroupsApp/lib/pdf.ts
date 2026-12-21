export function paymentSummary(total: number, received: number, money: (n: number) => string) {
  const due = Math.round(total * 100);
  const paidInPaise = Math.round(received * 100);
  const remaining = Math.max(0, due - paidInPaise);
  const paid = due > 0 && remaining === 0;
  const row = (label: string, amount: number, color: string) =>
    `<tr style="color:${color};font-weight:700;font-size:13px;">
      <td style="padding:10px 12px;">${label}</td>
      <td style="padding:10px 12px;text-align:right;">${money(amount / 100)}</td>
    </tr>`;
  const rows = [
    row('Total Paid', paidInPaise, '#12283e'),
    row('Balance Due', remaining, remaining ? '#b33636' : '#08756f'),
    paidInPaise > due ? row('Excess Paid', paidInPaise - due, '#12283e') : '',
    paid ? '<tr><td colspan="2" style="padding:10px 12px;text-align:center;color:#08756f;font-weight:700;border-top:1px solid #ddd;">Fully Paid</td></tr>' : '',
  ].join('');
  return { paid, rows };
}

// Expo Print on web prints the app window, so give the invoice its own document.
export function printDocument(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:1100px;border:0';
    frame.onload = () => {
      try {
        const target = frame.contentWindow;
        if (!target) throw new Error('Unable to open the invoice.');
        frame.onload = null;
        target.addEventListener('afterprint', () => frame.remove(), { once: true });
        target.print();
        resolve();
      } catch (error) {
        frame.remove();
        reject(error);
      }
    };
    frame.srcdoc = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`);
    document.body.appendChild(frame);
  });
}

type DecorSheet = {
  customerName: string; mobile: string; eventName: string; eventType: string;
  location: string; eventDate: string;
  decorItems: { name: string; quantity: number }[];
  requiredItems: { name: string; quantity: number; description?: string }[];
};

// Use only the fields needed for setup. Financial rows and notes never enter this document.
export function decorEventSheet(event: DecorSheet) {
  const escape = (text: string) => (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const section = (title: string, items: DecorSheet['requiredItems'], descriptions: boolean) =>
    items.length ? `<h2>${title}</h2><table>
      <thead><tr><th>Item</th>${descriptions ? '<th>Description</th>' : ''}<th>Qty</th></tr></thead>
      <tbody>${items.map(item => `<tr><td>${escape(item.name)}</td>${descriptions ? `<td>${escape(item.description || '')}</td>` : ''}<td>${item.quantity}</td></tr>`).join('')}</tbody>
    </table>` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Decor event</title>
    <style>
      body{padding:24px;font:14px/1.5 Arial,sans-serif;color:#12283e;overflow-wrap:anywhere}
      header{border-bottom:2px solid #08756f;padding-bottom:10px;font-weight:bold;color:#08756f}
      h1{font-size:22px;margin-bottom:4px}h2{font-size:16px;margin:22px 0 6px;break-after:avoid}
      table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px;border-bottom:1px solid #ccd9df}
      th{background:#edf6f5}tr{break-inside:avoid}th:last-child,td:last-child{text-align:right;width:60px}
    </style></head><body>
    <header>A1 Groups &middot; Decor event</header>
    <h1>${escape(event.eventName)}</h1>
    <div>${[event.eventType,event.eventDate,event.location].filter(Boolean).map(escape).join(' &middot; ')}</div>
    <p>Customer: ${escape(event.customerName)} &nbsp; ${escape(event.mobile)}</p>
    ${section('Decor Items',event.decorItems,false)}
    ${section('Items Required',event.requiredItems,true)}
    </body></html>`;
}
