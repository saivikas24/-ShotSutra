import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';
import type { Prediction } from '../types/prediction';

const score = (value: number) => `${(100 * value).toFixed(1)}%`;

export function PredictionResult({ result, actions }: { result: Prediction; actions?: ReactNode }) {
  const reducedMotion = useReducedMotion();
  return <motion.div className="analyzer-result" initial={reducedMotion ? false : { opacity: 0 }}
    animate={{ opacity: 1 }} transition={{ duration: reducedMotion ? 0 : .16 }}>
    <div className="analyzer-result__lead">
      <div><p className="result-caption">Predicted shot</p><h3>{result.top_class}</h3></div>
      <div className="result-score"><p className="result-caption">Model score</p><strong>{score(result.top_score)}</strong></div>
    </div>
    <div className="ranking">
      <h3>Top five shots</h3>
      <ol className="analyzer-score-list">
        {result.top5.map((entry, index) => <li key={entry.class_index}>
          <span className="rank-no" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <span>{entry.class_name}</span>
          <span className="score-track" aria-hidden="true"><span style={{ width: score(entry.score) }} /></span>
          <strong>{score(entry.score)}</strong>
        </li>)}
      </ol>
      <p className="score-note">Scores rank the shots. They are not calibrated probabilities.</p>
    </div>
    <div className="result-save">{actions}</div>
  </motion.div>;
}