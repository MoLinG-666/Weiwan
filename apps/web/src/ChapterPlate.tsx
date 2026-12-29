/** Spot illustrations echo each jacket. Use the reader's own ink, including in night mode. */
export function ChapterPlate({ motif }: { motif: number }) {
  return (
    <svg
      viewBox="0 0 150 90"
      aria-hidden="true"
      className="chapterPlate"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {motif === 3 ? (
        <>
          <circle cx="81" cy="43" r="30" fill="var(--chapter)" stroke="none" />
          <path d="M53 36Q74 47 109 36M58 29Q84 37 101 27M60 61Q83 69 106 57" stroke="var(--paper)" />
          <path d="M49 46C1 76 9 96 96 57C147 30 151 6 110 22M40 57C-4 88 93 51 117 31M57 53L101 37" />
          <path d="M25 23Q33 22 33 12Q34 22 42 23Q33 24 33 34Q32 25 25 23M122 66L128 66M125 63L125 69" />
          <circle cx="127" cy="11" r="4" fill="currentColor" />
        </>
      ) : (
        <>
          <circle cx={motif === 1 ? 91 : 86} cy="41" r="30" fill="var(--chapter)" stroke="none" />
          {motif === 1 ? (
            <>
              <path fill="var(--paper)" d="M42 68L49 28H61L68 67Z" />
              <path
                fill="currentColor"
                d="M48 40L63 33L64 41L46 48ZM45 55L65 47L66 56L43 64ZM42 28H68V31H42ZM44 15L55 8L66 15Z"
              />
              <path d="M55 3V9M47 17V27M52 18V27M58 18V27M64 17V27M27 21L39 21M33 15L40 17M33 28L40 25M70 20H81M70 16L76 14M71 24L77 26" />
              <path
                fill="currentColor"
                d="M11 74L24 68L27 65L39 63L51 60L72 63L78 68L87 72L69 71L61 75L42 72Z"
              />
              <path d="M89 74Q95 70 102 73T117 72T133 71M15 79Q21 77 29 78T43 79M50 79L71 78M68 83L98 81M108 78H126M95 67H114M89 61H103" />
            </>
          ) : motif === 2 ? (
            <>
              <path
                fill="currentColor"
                d="M12 73L14 58L24 58V41H40V63H45V55L62 49V69H71V58H83V37H94V31H103V53H113V48L129 42L132 69L140 73Z"
              />
              <path
                stroke="var(--paper)"
                d="M30 46V50M35 46V50M30 56V60M35 56V60M55 59V63M89 42V48M96 42V48M98 57V63M123 52V58M100 77H80"
              />
              <path d="M12 79H109M31 84H66M116 79H130M43 74V11M36 16H50M35 22H52M7 16Q24 34 43 17Q73 47 139 21M6 24Q24 43 43 22Q70 51 138 26" />
            </>
          ) : (
            <>
              <path fill="var(--paper)" d="M10 71L64 23L81 43L89 37L140 71Z" />
              <path
                fill="currentColor"
                d="M9 71L64 23L50 43L58 40L51 51L66 46L55 57L79 52L98 69ZM78 52L88 38L140 71L118 68L94 49L96 56Z"
              />
              <path d="M10 76L116 74M21 80H52M63 83L99 79M116 79H139" />
              {motif === 4 && (
                <path
                  fill="currentColor"
                  d="M22 32L11 54L19 51L8 68H35L26 51L34 54ZM126 22L114 47L120 44L106 63L117 61L110 71H143L133 56L141 58L130 43L137 46Z"
                />
              )}
            </>
          )}
          <path d="M107 15Q112 15 115 20Q117 14 124 12M126 28Q130 27 133 32Q134 28 140 26" />
        </>
      )}
    </svg>
  )
}
