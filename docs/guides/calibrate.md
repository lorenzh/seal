# Calibrate a filament

Three test prints find the values for a filament: temperature, pressure advance and flow. Do them in this order, because each one
is sliced with the values from the test before.

You need a profile of your own for the filament. The ones that come with OrcaSlicer can't be changed.

## With your agent

> Calibrate my new PLA with me.

1. The agent slices the first test and asks for the print. You confirm it like any other.
2. When it's done, take a photo of the test and send it to the agent.
3. The agent reads the value from the photo and saves it in the profile, with its reason.
4. It goes on with the next test.

If the photo doesn't show the difference, the agent asks you. For the flow test, run a finger over the pads. You can feel more than
a photo shows.

## In the browser

1. Open the filament profile and choose "Calibrate".
2. Choose "Prepare the test print", then "Go to print".
3. When it's done, choose "Add photo".
4. Choose the best block, height or pad, and save it.

<p>
<img src="../../site/shots/guides/calibrate-desktop.webp" alt="The temperature test: a tower with one block per temperature, and what to look for" width="640">
<img src="../../site/shots/guides/calibrate-phone.webp" alt="The temperature test on a phone" width="195">
</p>

Seal explains for each test what to look for.

## Good to know

- The test prints are made for a 0.4 mm nozzle.
- The pressure advance test only works on printers with Klipper. The Ender-3 V3 KE has it.
- A value belongs to the profile, so all spools with that profile get it.

[How the tests work](../calibration.md)
