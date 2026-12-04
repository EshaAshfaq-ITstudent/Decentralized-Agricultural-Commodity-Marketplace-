import { useEffect, useState } from "react";

type Metrics = { accuracy: number; damage: { precision: number; recall: number; "f1-score": number }; "macro avg": { "f1-score": number } };
type Evaluation = { label: string; metrics: Metrics; matrix: number[][] };
const folder = "/model-evaluation/";

export function ModelEvaluation() {
  const [reports, setReports] = useState<Evaluation[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read(file: string) {
      const response = await fetch(folder + file, { signal: controller.signal });
      if (!response.ok) throw new Error("Evaluation file unavailable");
      return response.json();
    }
    Promise.all([read("logistic-review-evaluation.json"), read("cnn-evaluation.json")])
      .then(([logistic, cnn]) => {
        if (!controller.signal.aborted) setReports([
          { label: "Logistic regression (default)", metrics: logistic.holdout_binary_report, matrix: logistic.holdout_binary_confusion },
          { label: "CNN (experimental)", metrics: cnn.classification_report, matrix: cnn.confusion_matrix },
        ]);
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  const percent = (value: number) => (value * 100).toFixed(1) + "%";
  return <div className="grid gap-5">
    <section className="panel grid gap-3">
      <h2>WheatVision grouped holdout</h2>
      <p>837 kernel images from 279 source-photo groups. The CNN checkpoint was selected on grouped validation. These results apply to controlled capture conditions. Independent lots and devices remain unverified.</p>
      <p><a className="table-link" href="https://data.mendeley.com/datasets/bx27hg9vwd/1" target="_blank" rel="noreferrer">WheatVision v1 dataset and CC BY 4.0 license</a></p>
      {error ? <p role="alert">The evaluation reports could not be loaded.</p> : !reports ? <div className="skeleton" role="status" aria-label="Loading metrics" /> :
        <div className="overflow-x-auto"><table><thead><tr><th>Model</th><th>Accuracy</th><th>Macro F1</th><th>Damage precision</th><th>Damage recall</th><th>Damage misses</th></tr></thead>
          <tbody>{reports.map(({ label, metrics, matrix }) => <tr key={label}><th scope="row">{label}</th><td>{percent(metrics.accuracy)}</td><td>{metrics["macro avg"]["f1-score"].toFixed(3)}</td><td>{percent(metrics.damage.precision)}</td><td>{percent(metrics.damage.recall)}</td><td>{matrix[1][0]}</td></tr>)}</tbody>
        </table></div>}
      <p className="muted">Metrics weight source-photo groups equally. Confusion matrix cells and damage misses count images.</p>
    </section>
    <figure className="panel"><img src={folder + "holdout-confusion-comparison.png"} alt="Confusion matrices for both models. Logistic missed 66 damaged kernels and the CNN missed 15." /><figcaption>Actual labels are rows. Predicted labels are columns.</figcaption></figure>
    <figure className="panel"><img src={folder + "cnn-training-curves.png"} alt="CNN training and validation loss over 12 epochs." /><figcaption>Frozen CNN training and validation loss. Epoch 7 was selected by validation macro F1.</figcaption></figure>
    <div className="flex gap-4 flex-wrap"><a className="table-link" href={folder + "logistic-review-evaluation.json"}>Logistic classification report</a><a className="table-link" href={folder + "cnn-evaluation.json"}>CNN classification report</a></div>
  </div>;
}
