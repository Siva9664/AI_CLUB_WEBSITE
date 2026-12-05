import React from 'react';
import './NeuSlider.css';

/* ==========================================================================
   NeuSlider — AI Club Website
   A neumorphic slider component
   ========================================================================== */

const NeuSliderProps = {
  value: number,
  onChange: (value: number) => void,
  min: number,
  max: number,
  step: number,
  disabled: boolean,
  className: string,
}

/* ==========================================================================
   NeuSlider — RENDER
   ========================================================================== */

export const NeuSlider: React.FC<NeuSliderProps> = ({
  value = 50,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  className,
}) => {
  const handleSlide = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && onChange) {
      onChange(val);
    }
  };

  return (
    <div className="neumorphic-slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={handleSlide}
        disabled={disabled}
        className="slider-input"
        aria-label="Value slider"
      />
    </div>
  );
};

/* ==========================================================================
   NeuSlider — CSS
   ========================================================================== */

export default NeuSlider.CSS = `
.neumorphic-slider {
  width: 100%;
}

.slider-input {
  width: 100%;
  height: var(--spacing-4);
  -webkit-appearance: none;
  appearance: none;
  background: var(--surface);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-full);
  outline: none;
  cursor: pointer;
  transition: var(--duration-fast) var(--easing-expo-out);
}

.slider-input::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: var(--spacing-5);
  height: var(--spacing-5);
  background: var(--accent-cyan);
  border-radius: var(--radius-full);
  cursor: pointer;
  transition: transform var(--duration-fast) var(--easing-expo-out);
  box-shadow: var(--neumoshadow);
}

.slider-input::-webkit-slider-thumb:hover {
  transform: scale(1.2);
}

.slider-input::-moz-range-thumb {
  width: var(--spacing-5);
  height: var(--spacing-5);
  background: var(--accent-cyan);
  border-radius: var(--radius-full);
  cursor: pointer;
  border: none;
}

.slider-input:focus {
  outline: var(--focus-ring);
}

.slider-input:focus-visible {
  outline: var(--focus-ring);
}

.slider-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .slider-input {
    transition: none !important;
  }
  .slider-input::-webkit-slider-thumb {
    transition: none !important;
  }
}
`;