'use client';

// The remade flyer (step 2). It is HTML written by Claude, so it runs in a sandboxed
// frame with no access to this site, its cookies or the database.
export default function Flyer({ html, name }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-flyer.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const open = () => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
  };
  return (
    <div>
      <div className="flyerbox">
        <iframe title="Remade flyer" sandbox="allow-scripts" srcDoc={html} />
      </div>
      <div className="row">
        <button type="button" className="btn" onClick={open}>
          Open full size
        </button>
        <button type="button" className="btn" onClick={download}>
          Download
        </button>
      </div>
    </div>
  );
}
