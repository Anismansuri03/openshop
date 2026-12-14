import ExamplePayProvider from "./services/example-pay"

/**
 * OpenShop example payment provider module (G16 reference extension).
 *
 * This directory is the copy source for the third-party provider
 * workflow (docs/G16_PROVIDER_DEVELOPER_GUIDE.md). It is NOT registered
 * at rest: a deployment registers its own copy under its own name.
 *
 * Loaded by Medusa's payment module provider loader when a registration
 * entry exists in `medusa-config.ts`:
 *
 *   {
 *     resolve: "./src/extensions/example-pay",
 *     id: "default",
 *     options: { webhookSecret: ... },
 *   }
 *
 * The loader `require()`s the registered module and reads this default
 * export's `services` array (see @medusajs/modules-sdk dist/loaders/
 * module-provider-loader.js), registers the class under the container
 * key `pp_example-pay_default`, and calls its static `validateOptions`
 * eagerly at boot.
 *
 * Credential-free: it never contacts a network and can never settle
 * real money. It exists to prove the extension seam (docs/EXTENSIBILITY.md).
 */
export default {
  services: [ExamplePayProvider],
}
