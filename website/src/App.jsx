import { useEffect } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { ScrollSmoother } from "gsap/ScrollSmoother"

import NavigationAndWalletHero from "./sections/navigation-and-wallet-hero/App.jsx"
import "./sections/navigation-and-wallet-hero/style.css"
import ExploreEthereum from "./sections/explore-ethereum/App.jsx"
import "./sections/explore-ethereum/style.css"
import SendReceiveAndSwap from "./sections/send-receive-and-swap/App.jsx"
import "./sections/send-receive-and-swap/style.css"
// Section 4 (wallet-capabilities) awaiting valid ZIP — source URL signature in prompt was malformed (70 chars vs 64).
import NftExperience from "./sections/nft-experience/App.jsx"
import "./sections/nft-experience/style.css"
import WatchWallets from "./sections/watch-wallets/App.jsx"
import "./sections/watch-wallets/style.css"
import UnderstandWalletActivity from "./sections/understand-wallet-activity/App.jsx"
import "./sections/understand-wallet-activity/style.css"
import WalletSecurity from "./sections/wallet-security/App.jsx"
import "./sections/wallet-security/style.css"
import OnboardingAndWallet from "./sections/onboarding-and-wallet/App.jsx"
import "./sections/onboarding-and-wallet/style.css"
import LatestFromFamily from "./sections/latest-from-family/App.jsx"
import "./sections/latest-from-family/style.css"
import DetailsAndRealTime from "./sections/details-and-real-time/App.jsx"
import "./sections/details-and-real-time/style.css"
import ProtectYourAssets from "./sections/protect-your-assets/App.jsx"
import "./sections/protect-your-assets/style.css"
import OrganiseYourWallet from "./sections/organise-your-wallet/App.jsx"
import "./sections/organise-your-wallet/style.css"
import SeeEverythingClearly from "./sections/see-everything-clearly/App.jsx"
import "./sections/see-everything-clearly/style.css"
import FriendsOfFamily from "./sections/friends-of-family/App.jsx"
import "./sections/friends-of-family/style.css"
import FrequentlyAskedQuestions from "./sections/frequently-asked-questions/App.jsx"
import "./sections/frequently-asked-questions/style.css"
import ExploreFamilyDownloadCall from "./sections/explore-family-download-call/App.jsx"
import "./sections/explore-family-download-call/style.css"
import Footer from "./sections/footer/App.jsx"
import "./sections/footer/style.css"

gsap.registerPlugin(ScrollTrigger, ScrollSmoother)

export default function App() {
  useEffect(() => {
    const ctx = gsap.context(() => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const compact = window.matchMedia("(max-width: 800px), (pointer: coarse)").matches
      const smoother = compact || reduceMotion
        ? null
        : ScrollSmoother.create({
            wrapper: "#smooth-wrapper",
            content: "#smooth-content",
            smooth: 2,
            effects: true
          })

      // Pin .shape when it reaches the center of the viewport, for 300px
      if (document.querySelector(".shape")) {
        ScrollTrigger.create({
          trigger: ".shape",
          pin: true,
          start: "center center",
          end: "+=300"
        })
      }

      // Smoothly scroll any button/link targeting a section with data-scroll-to
      const onClick = (e) => {
        const trigger = e.target.closest?.("[data-scroll-to]")
        if (!trigger) return
        const target = trigger.getAttribute("data-scroll-to")
        const node = target && document.querySelector(target)
        if (node) {
          e.preventDefault()
          if (smoother) smoother.scrollTo(target, true, "center center")
          else node.scrollIntoView({ behavior: "smooth", block: "start" })
        }
      }
      document.addEventListener("click", onClick)
      return () => {
        document.removeEventListener("click", onClick)
        smoother?.kill()
      }
    })

    return () => ctx.revert()
  }, [])

  return (
    <div id="smooth-wrapper">
      <div id="smooth-content">
        <div className="navigation-and-wallet-hero-root"><NavigationAndWalletHero /></div>
        <div className="explore-ethereum-root"><ExploreEthereum /></div>
        <div className="send-receive-and-swap-root"><SendReceiveAndSwap /></div>
        <div className="nft-experience-root"><NftExperience /></div>
        <div className="watch-wallets-root"><WatchWallets /></div>
        <div className="understand-wallet-activity-root"><UnderstandWalletActivity /></div>
        <div className="wallet-security-root"><WalletSecurity /></div>
        <div className="onboarding-and-wallet-root"><OnboardingAndWallet /></div>
        <div className="latest-from-family-root"><LatestFromFamily /></div>
        <div className="details-and-real-time-root"><DetailsAndRealTime /></div>
        <div className="protect-your-assets-root"><ProtectYourAssets /></div>
        <div className="organise-your-wallet-root"><OrganiseYourWallet /></div>
        <div className="see-everything-clearly-root"><SeeEverythingClearly /></div>
        <div className="friends-of-family-root"><FriendsOfFamily /></div>
        <div className="frequently-asked-questions-root"><FrequentlyAskedQuestions /></div>
        <div className="explore-family-download-call-root"><ExploreFamilyDownloadCall /></div>
        <div className="footer-root"><Footer /></div>
      </div>
    </div>
  )
}
