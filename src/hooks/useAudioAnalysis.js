
import { useEffect, useState } from 'react'

export function useAudioAnalysis() {
  const [audioData, setAudioData] = useState({
    amplitude: 0,
    frequency: 0,
    isSpeaking: false,
  })

  useEffect(() => {
    let audioCtx, analyzer, source, animationFrame;

    async function initAudio() {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)()
        analyzer = audioCtx.createAnalyser()
        analyzer.fftSize = 256
        
        // Use Microphone as the primary source for this prototype
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        source = audioCtx.createMediaStreamSource(stream)
        source.connect(analyzer)

        const dataArray = new Uint8Array(analyzer.frequencyBinCount)
        
        function update() {
          analyzer.getByteFrequencyData(dataArray)
          
          // Calculate average amplitude
          const sum = dataArray.reduce((a, b) => a + b, 0)
          const avg = sum / dataArray.length
          
          // Find dominant frequency (approximate)
          let maxVal = 0, maxIdx = 0
          for(let i=0; i<dataArray.length; i++) {
            if(dataArray[i] > maxVal) {
              maxVal = dataArray[i]
              maxIdx = i
            }
          }

          setAudioData({
            amplitude: avg / 128, // Normalize to 0-1
            frequency: maxIdx,
            isSpeaking: avg > 20, // Threshold for "active" sound
          })
          
          animationFrame = requestAnimationFrame(update)
        }
        update()
      } catch (err) {
        console.error("Audio init failed: ", err)
      }
    }

    initAudio()
    return () => {
      cancelAnimationFrame(animationFrame)
      if (audioCtx) audioCtx.close()
    }
  }, [])

  return audioData
}
