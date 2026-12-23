import { Upload, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Prediction = { label: "healthy" | "damage"; confidence: number; damage_score: number; model_version: string; review_required?: boolean; comparison?: Prediction };
const recentPredictions: { timestamp: string; prediction: Prediction }[] = [];

export function QualityUpload() {
  const [image, setImage] = useState<File>();
  const [preview, setPreview] = useState("");
  const [prediction, setPrediction] = useState<Prediction>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [compare, setCompare] = useState(false);
  const [history, setHistory] = useState(() => [...recentPredictions]);

  useEffect(() => {
    if (!image) { setPreview(""); return; }
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function select(file?: File) {
    if (pending) return;
    setPrediction(undefined);
    if (file && (file.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setError("Choose a JPEG, PNG or WebP up to 5 MiB.");
      setImage(undefined);
      return;
    }
    setError("");
    setImage(file);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!image) return;
    setPending(true);
    setError("");
    setPrediction(undefined);
    try {
      const form = new FormData();
      form.set("image", image);
      const response = await fetch("/quality-api/predict" + (compare ? "?compare=true" : ""), { method: "POST", body: form });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.detail === "string" ? result.detail : "Prediction service is unavailable.");
      }
      const result = await response.json() as Prediction;
      setPrediction(result);
      recentPredictions.unshift({ timestamp: new Date().toISOString(), prediction: result });
      recentPredictions.splice(5);
      setHistory([...recentPredictions]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Prediction failed.");
    } finally {
      setPending(false);
    }
  }

  return <div className="grid gap-5 lg:grid-cols-2">
    <form className="panel grid content-start gap-4" onSubmit={submit}>
      <h2>Image upload</h2>
      <div className="drop-field grid gap-2" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        select(event.dataTransfer.files[0]);
      }}>
        <label htmlFor="wheat-image"><Upload size={19} aria-hidden="true"/> Drop a kernel image or choose a file</label>
        <input id="wheat-image" type="file" accept="image/jpeg,image/png,image/webp" disabled={pending} onChange={(event) => {
          select(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }} />
        <p className="muted">JPEG, PNG, or WebP. Up to 5 MiB.</p>
      </div>
      {preview && image && <div className="grid gap-2">
        <div className="lab-preview" data-scanning={pending}><img className="max-h-56 w-full object-contain" src={preview} alt="Selected wheat kernel" /></div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="technical break-all">{image.name} | {(image.size / 1024).toFixed(0)} KiB | {image.type}</span>
          <button type="button" className="secondary inline-flex items-center gap-1" disabled={pending} onClick={() => select()}><X size={15}/> Remove image</button>
        </div>
      </div>}
      <label><input type="checkbox" checked={compare} disabled={pending} onChange={(event) => setCompare(event.target.checked)} /> Compare with experimental CNN</label>
      <button className="primary" disabled={!image || pending}>{pending ? "Analyzing..." : "Analyze image"}</button>
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </form>
    <section className="panel" aria-live="polite" aria-busy={pending}>
      <h2 className="mb-4">Prediction</h2>
      {prediction ? <>
        <p className="result mb-4">{prediction.review_required ? "Manual review recommended" : prediction.label === "damage" ? "Damage detected" : "Looks healthy"}</p>
        {prediction.review_required && <p className="muted mb-3">Model leans {prediction.label === "damage" ? "damaged" : "healthy"}. This score falls in the validation-selected review range.</p>}
        <dl className="grid gap-3">
          <div><dt>Model score for the predicted class</dt><dd className="technical">{(prediction.confidence * 100).toFixed(1)}%</dd></div>
          <div><dt>Damage score</dt><dd className="technical">{(prediction.damage_score * 100).toFixed(1)}%</dd></div>
          <div><dt>Model</dt><dd>{prediction.model_version}</dd></div>
        </dl>
      </> : <p className="muted">{pending ? "The model is checking the image." : "Your prediction will appear here after analysis."}</p>}
      {prediction?.comparison && <div className="notice mt-4">
        <h3 className="font-bold">Experimental CNN</h3>
        <p>{prediction.comparison.model_version} | {prediction.comparison.label === "damage" ? "Leans damaged" : "Leans healthy"}</p>
        <p>Damage score {(prediction.comparison.damage_score * 100).toFixed(1)}% | Manual review required</p>
        <p className="muted">Academic demonstration. This score is not calibrated and does not determine certification.</p>
      </div>}
      <p className="muted mt-4">Evaluated on controlled single-kernel photos. Scores are uncalibrated. The model does not measure moisture, contamination, or whole-lot quality. Independent lots and phone conditions remain unverified.</p>
      <p className="notice mt-6">Advisory only. An authorized inspector must approve the quality assessment before a certificate can be issued.</p>
    </section>
    <section className="panel lg:col-span-2">
      <h2 className="mb-3">Recent predictions</h2>
      <p className="muted">Results from this page session. Photos are excluded from history.</p>
      {history.length ? <ul className="grid gap-2 mt-3">{history.map(({ timestamp, prediction: item }) =>
        <li key={timestamp} className="notice">{new Date(timestamp).toLocaleTimeString()} | {item.review_required ? "Manual review" : item.label} | {(item.damage_score * 100).toFixed(1)}% damage score | {item.model_version}</li>)}</ul>
        : <p className="muted mt-3">No predictions yet.</p>}
    </section>
  </div>;
}
